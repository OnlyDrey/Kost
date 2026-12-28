/**
 * Guessing passwords is limited everywhere, also after a restart, without revealing accounts or
 * keeping people out (PD-IPA-11, PD-IPA-12). Synthetic accounts only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { scryptSync } from "node:crypto";
import request from "supertest";
import { ThrottlerStorage } from "@nestjs/throttler";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dummyPasswordHash, legacyRecoveryCodeHash, needsRehash, passwordWork, recoveryCodeHash } from "../src/modules/auth/crypto.util";
import { SignInThrottle, sourceOf } from "../src/modules/auth/sign-in-throttle";
import { createTestApp, createTestAppOnExistingDb, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const WRONG = "wrong password value";
const MINUTE = 60_000;
const oldHash = (password: string) => {
  const salt = Buffer.from("00112233445566778899aabbccddeeff", "hex");
  return `scrypt$16384$8$1$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`;
};

describe("sign-in protection", () => {
  let ctx: TestContext;
  let userId = "";
  /** The separate limit on requests per minute is not what these tests are about. */
  const http = () => {
    (ctx.app.get(ThrottlerStorage) as unknown as { storage: Map<string, unknown> }).storage.clear();
    return request(ctx.app.getHttpServer());
  };
  const signIn = (password: string, extra: object = {}, identifier = "a_fixture") => http().post("/api/v1/auth/login").send({ identifier, password, ...extra });
  const user = () => ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const row = (key: string) => ctx.prisma.authThrottle.findUnique({ where: { key } });
  const events = (eventType: string) => ctx.prisma.securityEvent.count({ where: { eventType } });
  /** Moves every wait into the past, as if the time had gone by. */
  const pass = async (ms: number) => {
    for (const entry of await ctx.prisma.authThrottle.findMany()) {
      await ctx.prisma.authThrottle.update({ where: { key: entry.key }, data: {
        blockedUntil: entry.blockedUntil && new Date(entry.blockedUntil.getTime() - ms),
        lastFailureAt: new Date(entry.lastFailureAt.getTime() - ms), expiresAt: new Date(entry.expiresAt.getTime() - ms),
      } });
    }
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Sign-in fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    userId = init.body.user.id;
  }, 60_000);
  beforeEach(async () => {
    vi.restoreAllMocks();
    await ctx.prisma.authThrottle.deleteMany({});
    await ctx.prisma.securityEvent.deleteMany({});
  });
  afterAll(() => ctx.cleanup());

  it("blocks after the limit, gives all attempts back afterwards, and forgets them after success", async () => {
    for (let i = 0; i < 5; i++) await signIn(WRONG).expect(401);
    await signIn(PASSWORD).expect(401);
    await pass(15 * MINUTE);
    await signIn(WRONG).expect(401);
    expect(await row(`account:${userId}`)).toMatchObject({ failures: 1, blockedUntil: null });
    await signIn(PASSWORD).expect(200);
    expect((await ctx.prisma.authThrottle.findMany()).map((entry) => entry.key)).toEqual([expect.stringMatching(/^source:/)]);
  });

  it("keeps a wait through a restart, also one that did not end well", async () => {
    for (let i = 0; i < 5; i++) await signIn(WRONG).expect(401);
    // A second server on the same file while the first never got to close.
    const again = await createTestAppOnExistingDb(ctx.tempDir, ctx.dbPath);
    try {
      const sent = await request(again.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "a_fixture", password: PASSWORD }).expect(401);
      expect(sent.body.code).toBe("INVALID_CREDENTIALS");
      await pass(15 * MINUTE);
      await request(again.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "a_fixture", password: PASSWORD }).expect(200);
    } finally {
      await again.app.close();
    }
  });

  it("counts parallel attempts one by one", async () => {
    // Straight to the service: the request limit per address would cut the burst short.
    const throttle = ctx.app.get(SignInThrottle);
    const policy = { maxFailedLoginAttempts: 5, lockoutDurationMinutes: 15 };
    const subject = { userId, version: 1, passwordHash: "unused" };
    const made = await Promise.all(Array.from({ length: 40 }, () => throttle.signIn(policy, "a_fixture", subject, "203.0.113.5", null)));
    expect(made.filter((attempt) => !attempt.blocked)).toHaveLength(5);
    expect(made.filter((attempt) => attempt.tripped)).toHaveLength(1);
    // An attempt that turned out right gives its own count back, also when it was the last one.
    const last = made.find((attempt) => attempt.tripped)!;
    await throttle.giveBack(last);
    expect(await row(`account:${userId}`)).toMatchObject({ failures: 4, rounds: 0, blockedUntil: null });
  });

  it("doubles the wait for one address, but never lets others lock an account for long", async () => {
    const throttle = ctx.app.get(SignInThrottle);
    const policy = { maxFailedLoginAttempts: 5, lockoutDurationMinutes: 15 };
    const subject = { userId, version: 1, passwordHash: "unused" };
    const waits: number[][] = [];
    for (let round = 0; round < 3; round++) {
      let last;
      for (let i = 0; i < 5; i++) last = await throttle.signIn(policy, "a_fixture", subject, "203.0.113.5", null);
      const until = async (part: string) => Math.round(((await ctx.prisma.authThrottle.findUniqueOrThrow({ where: { key: last!.buckets.find((b) => b.key.startsWith(part))!.key } })).blockedUntil!.getTime() - Date.now()) / MINUTE);
      waits.push([await until("pair:"), await until("account:")]);
      await pass(waits.at(-1)![0]! * MINUTE + 1000);
    }
    expect(waits).toEqual([[15, 15], [30, 15], [60, 15]]);
  });

  it("does not keep the owner out of a device used before, and limits that device too", async () => {
    const first = await signIn(PASSWORD).expect(200);
    const cookie = (first.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("kost_device="))!;
    expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Strict/); expect(cookie).not.toContain(userId);
    const known = cookie.split(";")[0]!;
    const fromDevice = (password: string, value = known) => signIn(password).set("Cookie", value);
    // Somebody else uses up the attempts, from the same address even.
    for (let i = 0; i < 6; i++) await signIn(WRONG).expect(401);
    await signIn(PASSWORD).expect(401);
    const back = await fromDevice(PASSWORD).expect(200);
    expect(JSON.stringify(back.headers["set-cookie"])).not.toContain("kost_device");
    expect((await row(`account:${userId}`))!.blockedUntil).not.toBeNull();
    // A changed cookie is no device, and the real one has a limit of its own.
    await fromDevice(PASSWORD, `${known.slice(0, -4)}AAAA`).expect(401);
    await ctx.prisma.authThrottle.deleteMany({});
    for (let i = 0; i < 5; i++) await fromDevice(WRONG).expect(401);
    await fromDevice(PASSWORD).expect(401);
    // The password being changed makes the device unknown.
    await ctx.prisma.authThrottle.deleteMany({ where: { key: { startsWith: "device:" } } });
    const { passwordHash } = await user();
    for (let i = 0; i < 5; i++) await signIn(WRONG);
    await ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash: oldHash(PASSWORD) } });
    await fromDevice(PASSWORD).expect(401);
    await ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  });

  it("treats an unknown name, a closed account and a wrong password the same way", async () => {
    const other = await ctx.prisma.participant.create({ data: { householdId: (await ctx.prisma.household.findFirstOrThrow()).id, displayName: "Fixture B" } });
    const closed = await ctx.prisma.user.create({ data: { participantId: other.id, username: "b_fixture", usernameNorm: "b_fixture", passwordHash: oldHash(PASSWORD), isActive: false } });
    const throttle = ctx.app.get(SignInThrottle);
    const seen: Record<string, unknown[]> = {};
    const before = (await user()).passwordHash;
    for (const [name, password, hash] of [["a_fixture", WRONG, before], ["a_fixture", WRONG, oldHash(PASSWORD)], ["b_fixture", PASSWORD, before], ["nobody_here", PASSWORD, before], ["A secret typed as a name", PASSWORD, before]] as const) {
      await ctx.prisma.authThrottle.deleteMany({}); await ctx.prisma.securityEvent.deleteMany({});
      await ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash: hash } });
      const spies = [vi.spyOn(ctx.prisma.user, "findFirst"), vi.spyOn(ctx.prisma.participant, "findUnique"), vi.spyOn(throttle, "signIn"), vi.spyOn(ctx.prisma.user, "update")];
      const steps: unknown[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await signIn(password, {}, name);
        steps.push([res.status, res.body.code, res.body.message, Object.keys(res.body).sort(), Object.keys(res.headers).filter((h) => !h.startsWith("x-ratelimit")).sort()]);
      }
      steps.push(spies.map((spy) => spy.mock.calls.length), await ctx.prisma.securityEvent.count(),
        (await ctx.prisma.authThrottle.findMany({ orderBy: { key: "asc" } })).map((entry) => [entry.failures, entry.rounds, Boolean(entry.blockedUntil)]).sort());
      seen[`${name} ${hash === before}`] = steps;
      vi.restoreAllMocks();
    }
    const [first, ...rest] = Object.values(seen);
    for (const steps of rest) expect(steps).toEqual(first);
    expect(JSON.stringify(await ctx.prisma.authThrottle.findMany())).not.toMatch(/secret typed|127\.0\.0\.1/i);
    await ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash: before } });
    await ctx.prisma.user.delete({ where: { id: closed.id } });
  }, 30_000);

  it("does the same amount of hashing for earlier, current and unknown accounts", async () => {
    const cost = (hash: string) => passwordWork(hash)!.reduce((sum, { N, r, p }) => sum + N * r * p, 0);
    const current = await dummyPasswordHash();
    expect(cost(oldHash(PASSWORD))).toBe(cost(current));
    expect(passwordWork("scrypt$2$8$1$00$00")).toBeUndefined();
    // Supporting evidence only: medians of a few rounds, with a wide margin for a busy machine.
    const { verifyPassword } = await import("../src/modules/auth/crypto.util");
    const old = oldHash(PASSWORD);
    const times: Record<"old" | "current", number[]> = { old: [], current: [] };
    for (let i = 0; i < 9; i++) for (const [kind, hash] of [["old", old], ["current", current]] as const) {
      const start = performance.now();
      expect(await verifyPassword(WRONG, hash)).toBe(false);
      times[kind].push(performance.now() - start);
    }
    const median = (list: number[]) => list.sort((a, b) => a - b)[4]!;
    const ratio = median(times.old) / median(times.current);
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(2.5);
  });

  it("limits a signed-in person's guesses on their own, and ends the session that used them up", async () => {
    const token = (await signIn(PASSWORD).expect(200)).body.accessToken as string;
    const other = (await signIn(PASSWORD).expect(200)).body.accessToken as string;
    const as = (bearer: string, path: string, body: object) => http().post(`/api/v1${path}`).set("Authorization", `Bearer ${bearer}`).send(body);
    // Failed sign-ins from elsewhere do not stop somebody who is signed in.
    for (let i = 0; i < 5; i++) await signIn(WRONG).expect(401);
    await as(other, "/auth/reauthenticate", { password: PASSWORD }).expect(200);
    for (let i = 0; i < 4; i++) await as(token, "/auth/reauthenticate", { password: WRONG }).expect(401);
    expect((await row(`confirm:${userId}`))!.failures).toBe(4);
    await as(token, "/auth/password", { currentPassword: WRONG, newPassword: "Another synthetic passphrase" }).expect(401);
    expect((await row(`confirm:${userId}`))!.blockedUntil).not.toBeNull();
    await http().get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(401);
    await http().get("/api/v1/auth/me").set("Authorization", `Bearer ${other}`).expect(200);
    // Not even the right password confirms anything while it waits.
    await as(other, "/auth/reauthenticate", { password: PASSWORD }).expect(401);
  });

  it("strengthens an earlier password hash and recovery code when they are used", async () => {
    const old = oldHash(PASSWORD);
    await ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash: old } });
    expect(needsRehash(old)).toBe(true);
    await signIn(WRONG).expect(401);
    expect((await user()).passwordHash).toBe(old);
    await signIn(PASSWORD).expect(200);
    const { passwordHash } = await user();
    expect(needsRehash(passwordHash)).toBe(false);

    await ctx.prisma.totpSecret.create({ data: { userId, encryptedSecret: "unused", isEnabled: true } });
    await ctx.prisma.recoveryCode.createMany({ data: [
      { userId, codeHash: legacyRecoveryCodeHash(userId, "ABCD-EFGH") }, { userId, codeHash: await recoveryCodeHash(userId, "JKLM-NPQR") },
    ] });
    // Asking for the code is no failure. It does not wipe earlier failures either.
    await signIn(WRONG).expect(401);
    expect((await signIn(PASSWORD)).body.code).toBe("TOTP_REQUIRED");
    expect((await row(`account:${userId}`))!.failures).toBe(1);
    for (const recoveryCode of ["abcd efgh", "JKLMNPQR"]) {
      await signIn(PASSWORD, { recoveryCode }).expect(200);
      expect((await signIn(PASSWORD, { recoveryCode })).body.code).toBe("INVALID_TOTP_CODE");
    }
    await ctx.prisma.totpSecret.delete({ where: { userId } });
  });

  it("lets nobody in when failures cannot be recorded", async () => {
    const sessions = await ctx.prisma.session.count();
    await ctx.prisma.$executeRawUnsafe("CREATE TRIGGER no_throttle BEFORE INSERT ON auth_throttles BEGIN SELECT RAISE(ABORT, 'full'); END");
    try {
      expect((await signIn(PASSWORD).expect(503)).body.code).toBe("SIGN_IN_UNAVAILABLE");
      expect(await ctx.prisma.session.count()).toBe(sessions);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER no_throttle");
    }
  });

  it("removes what has expired and limits how much invented names can fill", async () => {
    const throttle = ctx.app.get(SignInThrottle);
    const make = (key: string, ago: number, blocked = false) => ctx.prisma.authThrottle.create({ data: {
      key, failures: 1, lastFailureAt: new Date(Date.now() - ago), blockedUntil: blocked ? new Date(Date.now() + MINUTE) : null, expiresAt: new Date(Date.now() + 24 * 60 * MINUTE - ago),
    } });
    await make("name:expired", 25 * 60 * MINUTE);
    await make("name:blocked", 90 * MINUTE, true);
    for (let i = 0; i < 6; i++) await make(`name:${i}`, (10 - i) * MINUTE);
    expect(await throttle.prune(4)).toBe(4);
    expect((await ctx.prisma.authThrottle.findMany({ orderBy: { key: "asc" } })).map((entry) => entry.key)).toEqual(["name:3", "name:4", "name:5", "name:blocked"]);
  });

  it("counts an IPv6 network and an IPv4 address in either notation as one source", () => {
    expect(sourceOf("::ffff:203.0.113.5")).toBe(sourceOf("203.0.113.5"));
    expect(sourceOf("2001:db8:0:7::1")).toBe(sourceOf("2001:0db8:0000:0007:aaaa::9"));
    expect(sourceOf("2001:db8::1")).toBe("2001:db8:0:0");
    expect(sourceOf("2001:db8:0:7::1")).not.toBe(sourceOf("2001:db8:0:8::1"));
    expect(sourceOf(null)).toBe("");
  });
  it("does not record a blocked attempt as a new failure", async () => {
    for (let i = 0; i < 7; i++) await signIn(WRONG).expect(401);
    expect([await events("LOGIN_FAILED"), await events("ACCOUNT_LOCKED"), await events("LOGIN_BLOCKED")]).toEqual([4, 1, 2]);
  });
});

describe("the address that counts", () => {
  it.each([false, true])("ignores a forged forwarding header unless a proxy is trusted (%s)", async (trustProxy) => {
    const ctx = await createTestApp({ trustProxy });
    try {
      const sources = new Set<string>();
      const counted = vi.spyOn(ctx.app.get(SignInThrottle), "signIn");
      for (const header of ["198.51.100.1", "198.51.100.2", "203.0.113.9, 198.51.100.3"]) {
        await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").set("X-Forwarded-For", header).send({ identifier: "nobody", password: WRONG }).expect(401);
        sources.add(String(counted.mock.calls.at(-1)![3]));
      }
      // Behind one proxy only the address that the proxy added counts, never what the client wrote before it.
      expect([...sources]).toEqual(trustProxy ? ["198.51.100.1", "198.51.100.2", "198.51.100.3"] : [expect.stringMatching(/127\.0\.0\.1$/)]);
    } finally {
      await ctx.cleanup();
    }
  }, 30_000);
});

describe("upgrading a database that keeps the lock on the account", () => {
  it("moves locks and failures along", () => {
    const db = new DatabaseSync(":memory:");
    const dir = resolve(__dirname, "../prisma/migrations");
    const all = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    const at = all.findIndex((name) => name.endsWith("auth_throttles"));
    const run = (name: string) => db.exec(readFileSync(join(dir, name, "migration.sql"), "utf8"));
    for (const name of all.slice(0, at)) run(name);
    const until = Date.now() + 10 * MINUTE;
    db.exec(`INSERT INTO households (id, name, updated_at) VALUES ('h', 'Fixture', 1)`);
    for (const [id, failures, locked] of [["locked", 5, until], ["failing", 2, null], ["quiet", 0, null]] as const) {
      db.exec(`INSERT INTO participants (id, household_id, display_name, updated_at) VALUES ('p-${id}', 'h', '${id}', 1)`);
      db.prepare("INSERT INTO users (id, participant_id, username, username_norm, password_hash, failed_login_count, locked_until, updated_at) VALUES (?, ?, ?, ?, 'x', ?, ?, ?)")
        .run(id, `p-${id}`, id, id, failures, locked, until - 1000);
    }
    for (const name of all.slice(at)) run(name);
    expect(db.prepare("SELECT key, failures, rounds, blocked_until, expires_at FROM auth_throttles ORDER BY key").all().map((entry) => ({ ...entry }))).toEqual([
      { key: "account:failing", failures: 2, rounds: 0, blocked_until: null, expires_at: until - 1000 + 24 * 60 * MINUTE },
      { key: "account:locked", failures: 0, rounds: 1, blocked_until: until, expires_at: until + 24 * 60 * MINUTE },
    ]);
    expect(db.prepare("SELECT count(*) AS n FROM users").get()!["n"]).toBe(3);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    db.close();
  });
});
