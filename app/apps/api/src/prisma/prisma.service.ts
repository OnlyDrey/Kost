import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma, PrismaClient } from "@prisma/client";
import { StructuredLogger } from "../common/logger";
import { todayInTimeZone } from "../domain/dates";

/**
 * Ensures SQLite file URLs use a single serialized Prisma connection so
 * per-connection PRAGMAs (foreign_keys, busy_timeout, synchronous) apply to
 * every query and concurrent writes do not contend across multiple intra-process
 * SQLite connections. Non-SQLite URLs (e.g. PostgreSQL) are returned unchanged.
 */
export function normalizeSqliteDatasourceUrl(
  rawUrl: string | undefined,
): string | undefined {
  if (!rawUrl || !rawUrl.startsWith("file:")) {
    return rawUrl;
  }
  const [base, existingQuery = ""] = rawUrl.split("?", 2);
  const params = new URLSearchParams(existingQuery);
  if (!params.has("connection_limit")) {
    params.set("connection_limit", "1");
  }
  if (!params.has("socket_timeout")) {
    params.set("socket_timeout", "10");
  }
  if (!params.has("pool_timeout")) {
    params.set("pool_timeout", "20");
  }
  return `${base}?${params.toString()}`;
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  // A single SQLite connection must not be reacquired by a nested service.
  private readonly units = new AsyncLocalStorage<{
    db: Prisma.TransactionClient;
    rollback: Array<() => Promise<void>>;
  }>();

  current(): Prisma.TransactionClient {
    return this.units.getStore()?.db ?? this;
  }

  onRollback(effect: () => Promise<void>): void {
    this.units.getStore()?.rollback.push(effect);
  }

  async atomic<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const unit = this.units.getStore();
    if (unit) return work(unit.db);
    const rollback: Array<() => Promise<void>> = [];
    try {
      return await this.$transaction(
        (db) => this.units.run({ db, rollback }, () => work(db)),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 15000 },
      );
    } catch (error) {
      for (const effect of rollback) await effect();
      throw error;
    }
  }

  private readonly logger = new StructuredLogger();

  constructor() {
    const normalizedUrl = normalizeSqliteDatasourceUrl(
      process.env["DATABASE_URL"],
    );
    super({
      ...(normalizedUrl
        ? { datasources: { db: { url: normalizedUrl } } }
        : {}),
      // The client prints query arguments with its errors. Failures still throw
      // and are logged through the allow-list; debug is an explicit operator opt-in.
      log: process.env["LOG_LEVEL"] === "debug" ? ["warn", "error"] : [],
      errorFormat: "minimal",
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.configureSqlitePragmas();
  }

  async configureSqlitePragmas(): Promise<void> {
    const dbUrl = process.env["DATABASE_URL"] ?? "";
    if (!dbUrl.startsWith("file:") && !dbUrl.includes("sqlite")) {
      return;
    }
    // Enforce relational integrity, WAL concurrency, and busy retry timeout
    await this.$queryRawUnsafe("PRAGMA foreign_keys = ON;");
    await this.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
    await this.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
    await this.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
    this.logger.debug("SQLite pragmas applied");
  }

  /** The date where the household lives. Never the server's or UTC's, which differ around midnight. */
  async householdToday(householdId: string): Promise<string> {
    const settings = await this.current().householdSettings.findUnique({ where: { householdId }, select: { timeZone: true } });
    return todayInTimeZone(settings?.timeZone ?? "Europe/Oslo");
  }

  async checkHealth(): Promise<{ ok: boolean; latencyMs: number }> {
    const start = Date.now();
    try {
      await this.$queryRawUnsafe("SELECT 1;");
      return { ok: true, latencyMs: Date.now() - start };
    } catch {
      return { ok: false, latencyMs: Date.now() - start };
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

/** A service command joins the caller's transaction or owns the outer commit. */
export function Atomic<Args extends unknown[], Result>(
  _target: object,
  _name: string,
  descriptor: TypedPropertyDescriptor<(...args: Args) => Promise<Result>>,
): void {
  const command = descriptor.value!;
  descriptor.value = function (this: { store: PrismaService }, ...args: Args) {
    return this.store.atomic(() => command.apply(this, args));
  };
}
