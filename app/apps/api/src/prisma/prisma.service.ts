import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { StructuredLogger } from "../common/logger";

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
  private readonly logger = new StructuredLogger();

  constructor() {
    const normalizedUrl = normalizeSqliteDatasourceUrl(
      process.env["DATABASE_URL"],
    );
    super({
      ...(normalizedUrl
        ? { datasources: { db: { url: normalizedUrl } } }
        : {}),
      log:
        process.env["LOG_LEVEL"] === "debug"
          ? ["warn", "error"]
          : ["error"],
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
