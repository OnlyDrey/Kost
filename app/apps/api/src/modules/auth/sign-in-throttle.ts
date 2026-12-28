import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { DomainException } from "../../common/errors";
import { applicationKeys } from "../../config/app-keys";
import { getEnv } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";

/**
 * Failed sign-ins, kept in the database so that a restart does not forget them (PD-IPA-12).
 *
 * An attempt is counted before the password is checked and given back if it was right. A burst of
 * parallel attempts therefore cannot get past the limit, and an attempt cut off by a crash counts.
 * Existing and unknown user names go through the same steps (PD-IPA-11).
 *
 * Who is counted:
 * - the account, from everywhere: a fixed wait, so nobody can keep an account locked for long;
 * - one address for one account, and one address for all accounts: waits that double;
 * - a device the person has signed in from before is counted on its own instead of all of these, so
 *   that somebody else's failures do not keep the owner out.
 */
const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;
/** Past this, the oldest entries that block nothing are dropped. */
const MAX_ENTRIES = 20_000;
const PRUNE_EVERY = 200;
/** One address may fail this many times the account limit, over all user names. */
const SOURCE_FACTOR = 10;

interface Bucket { key: string; limit: number; waitMs: number; maxWaitMs: number }
export interface ThrottlePolicy { maxFailedLoginAttempts: number; lockoutDurationMinutes: number }
export interface Attempt { buckets: Array<Bucket & { tripped: boolean }>; blocked: boolean; tripped: boolean }
export interface SignInSubject { userId: string; version: number; passwordHash: string }

/** Names and addresses are stored only as keyed hashes: people sometimes type a password as the name. */
function digest(...parts: string[]): string {
  return createHmac("sha256", applicationKeys(getEnv())[0]!).update(["kost-sign-in", ...parts].join("\u0000")).digest("hex").slice(0, 40);
}

/** An IPv6 subscriber usually holds a whole /64, so that is what counts as one address. */
export function sourceOf(ipAddress: string | null | undefined): string {
  const ip = (ipAddress ?? "").replace(/^::ffff:(?=\d+\.)/i, "").replace(/%.*$/, "").toLowerCase();
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const groups = tail === undefined ? front : [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

const unavailable = () => new DomainException(HttpStatus.SERVICE_UNAVAILABLE, "SIGN_IN_UNAVAILABLE", "Sign-in is not available right now. Try again shortly.");

@Injectable()
export class SignInThrottle {
  private sincePrune = 0;

  constructor(private readonly prisma: PrismaService) {}

  /** Counts one attempt to sign in. `device` is the entry from `knownDevice`, if there is one. */
  signIn(policy: ThrottlePolicy, name: string, subject: SignInSubject | null, ipAddress: string | null | undefined, device: string | null): Promise<Attempt> {
    const limit = policy.maxFailedLoginAttempts;
    const waitMs = policy.lockoutDurationMinutes * 60_000;
    if (subject && device) return this.count([{ key: `device:${digest("device-entry", subject.userId, device)}`, limit, waitMs, maxWaitMs: DAY }]);
    const source = sourceOf(ipAddress);
    // The version changes with the password, so a recovered account starts afresh.
    const who = subject ? `${subject.userId}|${subject.version}` : name;
    return this.count([
      { key: subject ? `account:${subject.userId}` : `name:${digest("name", name)}`, limit, waitMs, maxWaitMs: waitMs },
      { key: `pair:${digest("pair", source, who)}`, limit, waitMs, maxWaitMs: DAY },
      { key: `source:${digest("source", source)}`, limit: limit * SOURCE_FACTOR, waitMs, maxWaitMs: Math.max(waitMs, HOUR) },
    ]);
  }

  /** Counts one attempt of a signed-in person to confirm the password. Failed sign-ins do not affect it. */
  confirmation(policy: ThrottlePolicy, userId: string): Promise<Attempt> {
    const waitMs = policy.lockoutDurationMinutes * 60_000;
    return this.count([{ key: `confirm:${userId}`, limit: policy.maxFailedLoginAttempts, waitMs, maxWaitMs: waitMs }]);
  }

  /** Counts one attempt to prove a recovery with a code or the present password. */
  recovery(policy: ThrottlePolicy, userId: string): Promise<Attempt> {
    return this.count([{ key: `recover:${userId}`, limit: policy.maxFailedLoginAttempts, waitMs: policy.lockoutDurationMinutes * 60_000, maxWaitMs: DAY }]);
  }

  /** The attempt was no failure, but nothing is proven yet either: only its own count is given back. */
  async giveBack(attempt: Attempt): Promise<void> {
    if (attempt.blocked) return;
    await this.guarded(() => this.prisma.atomic((tx) => this.undo(tx, attempt.buckets)));
  }

  /** The person proved who they are. The address keeps its other failures. */
  async succeeded(attempt: Attempt): Promise<void> {
    await this.guarded(() => this.prisma.atomic(async (tx) => {
      const [source, own] = [attempt.buckets.filter((b) => b.key.startsWith("source:")), attempt.buckets.filter((b) => !b.key.startsWith("source:"))];
      await tx.authThrottle.deleteMany({ where: { key: { in: own.map((b) => b.key) } } });
      await this.undo(tx, source);
    }));
  }

  private async count(buckets: Bucket[]): Promise<Attempt> {
    const attempt = await this.guarded(() => this.prisma.atomic(async (tx) => {
      const now = Date.now();
      const rows = new Map((await tx.authThrottle.findMany({ where: { key: { in: buckets.map((b) => b.key) } } })).map((row) => [row.key, row]));
      if ([...rows.values()].some((row) => row.blockedUntil && row.blockedUntil.getTime() > now)) {
        return { buckets: [], blocked: true, tripped: false };
      }
      const counted: Attempt["buckets"] = [];
      for (const bucket of buckets) {
        const row = rows.get(bucket.key);
        const known = row && row.expiresAt.getTime() > now ? row : { failures: 0, rounds: 0 };
        const tripped = known.failures + 1 >= bucket.limit;
        const until = tripped ? now + Math.min(bucket.waitMs * 2 ** Math.min(known.rounds, 20), bucket.maxWaitMs) : null;
        const data = {
          failures: tripped ? 0 : known.failures + 1, rounds: known.rounds + (tripped ? 1 : 0),
          blockedUntil: until ? new Date(until) : null, lastFailureAt: new Date(now), expiresAt: new Date((until ?? now) + DAY),
        };
        await tx.authThrottle.upsert({ where: { key: bucket.key }, create: { key: bucket.key, ...data }, update: data });
        counted.push({ ...bucket, tripped });
      }
      return { buckets: counted, blocked: false, tripped: counted.some((b) => b.tripped) };
    }));
    if (++this.sincePrune >= PRUNE_EVERY) {
      this.sincePrune = 0;
      await this.prune();
    }
    return attempt;
  }

  private async undo(tx: Prisma.TransactionClient, buckets: Attempt["buckets"]): Promise<void> {
    for (const { key, limit, tripped } of buckets) {
      if (tripped) await tx.authThrottle.updateMany({ where: { key, rounds: { gt: 0 } }, data: { failures: limit - 1, rounds: { decrement: 1 }, blockedUntil: null } });
      else await tx.authThrottle.updateMany({ where: { key, failures: { gt: 0 } }, data: { failures: { decrement: 1 } } });
    }
  }

  /** Removes what has expired, and keeps invented names and addresses from filling the database. */
  async prune(maxEntries = MAX_ENTRIES): Promise<number> {
    const now = new Date();
    let { count } = await this.prisma.authThrottle.deleteMany({ where: { expiresAt: { lte: now } } });
    const excess = (await this.prisma.authThrottle.count()) - maxEntries;
    if (excess > 0) {
      const oldest = await this.prisma.authThrottle.findMany({
        where: { OR: [{ blockedUntil: null }, { blockedUntil: { lte: now } }] }, orderBy: { lastFailureAt: "asc" }, take: Math.min(excess, 500), select: { key: true },
      });
      count += (await this.prisma.authThrottle.deleteMany({ where: { key: { in: oldest.map((row) => row.key) } } })).count;
    }
    return count;
  }

  /** Without its records the limit does not hold, so nobody signs in until they work again. */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof DomainException) throw error;
      throw unavailable();
    }
  }
}

/** Ends the waits of one account after its owner recovered it. */
export const accountThrottleKeys = (userId: string) => [`account:${userId}`, `confirm:${userId}`, `recover:${userId}`];

const DEVICE_LIMIT = 4;
const devicePattern = /^[\w-]{22}\.[\w-]{43}$/;
/** Changing the password, or the application key, makes every known device unknown. */
const deviceProof = (subject: SignInSubject, nonce: string) =>
  createHmac("sha256", applicationKeys(getEnv())[0]!).update(["kost-device", subject.userId, subject.passwordHash, nonce].join("\u0000")).digest();

/** The entry in the device cookie that belongs to this account, or null. */
export function knownDevice(cookie: string | undefined, subject: SignInSubject): string | null {
  for (const entry of deviceEntries(cookie)) {
    const [nonce, proof] = entry.split(".") as [string, string];
    if (timingSafeEqual(Buffer.from(proof, "base64url"), deviceProof(subject, nonce))) return nonce;
  }
  return null;
}

const deviceEntries = (cookie: string | undefined) => (cookie ?? "").split("~").filter((entry) => devicePattern.test(entry)).slice(0, DEVICE_LIMIT);

/** Adds this account to the device's cookie. Several people may share one device. */
export function rememberDevice(cookie: string | undefined, subject: SignInSubject): string {
  const nonce = randomBytes(16).toString("base64url");
  return [`${nonce}.${deviceProof(subject, nonce).toString("base64url")}`, ...deviceEntries(cookie)].slice(0, DEVICE_LIMIT).join("~");
}
