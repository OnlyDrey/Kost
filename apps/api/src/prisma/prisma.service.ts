import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { StructuredLogger } from "../common/logger";

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new StructuredLogger();

  constructor() {
    super({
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
