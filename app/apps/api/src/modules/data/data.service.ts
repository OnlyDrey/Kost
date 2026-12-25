import { createHash } from "crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  mkdtempSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { basename, dirname, join, resolve } from "path";
import { DatabaseSync } from "node:sqlite";
import { HttpStatus, Injectable } from "@nestjs/common";
import { z } from "zod";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { StructuredLogger } from "../../common/logger";
import { databaseAdmission } from "../../common/maintenance-admission";
import { getEnv } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import {
  decryptBufferWithPassword,
  encryptBufferWithPassword,
} from "../auth/crypto.util";
import { AuthorizationService } from "../authorization/authorization.service";
import { SecurityEventsService } from "../security/security-events.service";
import type { CreateBackupDto, RestoreBackupDto } from "./data.dto";
import { prepareRestoreCandidate } from "./restore-candidate";
import { BACKUP_SCHEMA_VERSION } from "./backup-format";
import { APP_VERSION } from "../../common/version";

const SCHEMA_VERSION = BACKUP_SCHEMA_VERSION;
const SQLITE_HEADER = "SQLite format 3\0";

const registerImportItem = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(""),
  artworkKind: z.enum(["auto", "icon", "text", "image"]).optional().default("auto"),
  artworkValue: z.string().max(64).optional().default(""),
  artworkColor: z
    .string()
    .regex(/^(auto|transparent|#[0-9a-fA-F]{6})$/)
    .optional()
    .default("auto"),
});

const ownExportSchema = z.object({
  format: z.literal("kost-export"),
  schemaVersion: z.literal(SCHEMA_VERSION),
  exportedAt: z.string().optional(),
  categories: z.array(registerImportItem).optional().default([]),
  vendors: z.array(registerImportItem).optional().default([]),
  methods: z.array(registerImportItem).optional().default([]),
});

function removeSidecars(dbPath: string): void {
  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(`${dbPath}${suffix}`)) unlinkSync(`${dbPath}${suffix}`);
  }
}

function resolveSqliteDbFilePath(): string {
  const dbUrl = process.env["DATABASE_URL"] ?? "";
  if (!dbUrl.startsWith("file:")) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "SQLITE_REQUIRED",
      "SQLite file backup/restore requires a file: DATABASE_URL.",
    );
  }
  const rawPath = dbUrl.slice("file:".length).split("?")[0]!;
  return resolve("prisma", decodeURIComponent(rawPath));
}

@Injectable()
export class DataManagementService {
  private readonly logger = new StructuredLogger();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  // ---- VERSIONED OWN-FORMAT EXPORT & IMPORT (FR-065) ----

  async exportOwnFormat(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "data", action: "export" });
    const accessibleGroups = await this.authz.getAccessibleGroupIds(auth, "expenses", "read");

    const [categories, vendors, methods, groups, templates, expenses, loans] =
      await Promise.all([
        this.prisma.category.findMany({
          where: { householdId: auth.householdId, isArchived: false },
        }),
        this.prisma.vendor.findMany({
          where: { householdId: auth.householdId, isArchived: false },
        }),
        this.prisma.paymentMethod.findMany({
          where: { householdId: auth.householdId, isArchived: false },
        }),
        this.prisma.financialGroup.findMany({
          where: { householdId: auth.householdId, id: { in: accessibleGroups } },
        }),
        this.prisma.expenseTemplate.findMany({
          where: { householdId: auth.householdId, groupId: { in: accessibleGroups } },
        }),
        this.prisma.expense.findMany({
          where: { householdId: auth.householdId, groupId: { in: accessibleGroups } },
          include: { lines: true, allocations: true, payments: true },
        }),
        this.prisma.loan.findMany({
          where: { householdId: auth.householdId, groupId: { in: accessibleGroups } },
        }),
      ]);

    return {
      format: "kost-export",
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      visibilityScoped: true,
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        artworkKind: c.artworkKind,
        artworkValue: c.artworkValue,
        artworkColor: c.artworkColor,
      })),
      vendors: vendors.map((v) => ({
        id: v.id,
        name: v.name,
        description: v.description,
        artworkKind: v.artworkKind,
        artworkValue: v.artworkValue,
        artworkColor: v.artworkColor,
      })),
      methods: methods.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        artworkKind: m.artworkKind,
        artworkValue: m.artworkValue,
        artworkColor: m.artworkColor,
      })),
      groups,
      templates,
      expenses,
      loans,
    };
  }

  previewImport(auth: AuthContext, payload: Record<string, unknown>) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const parsed = ownExportSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        valid: false,
        errors: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      };
    }
    return {
      valid: true,
      schemaVersion: parsed.data.schemaVersion,
      counts: {
        categories: parsed.data.categories.length,
        vendors: parsed.data.vendors.length,
        methods: parsed.data.methods.length,
      },
      errors: [],
    };
  }

  async applyImport(auth: AuthContext, payload: Record<string, unknown>) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const parsed = ownExportSchema.safeParse(payload);
    if (!parsed.success) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_IMPORT_FILE",
        "Import file failed schema validation. No data was modified.",
        {
          fieldErrors: parsed.error.issues.map((i) => ({
            field: i.path.join(".") || "payload",
            code: "INVALID",
            message: i.message,
          })),
        },
      );
    }

    const counts = await this.prisma.$transaction(async (tx) => {
      let categoriesCreated = 0;
      let vendorsCreated = 0;
      let methodsCreated = 0;

      for (const c of parsed.data.categories) {
        const exists = await tx.category.findFirst({
          where: { householdId: auth.householdId, name: c.name },
        });
        if (!exists) {
          await tx.category.create({
            data: { householdId: auth.householdId, ...c },
          });
          categoriesCreated++;
        }
      }
      for (const v of parsed.data.vendors) {
        const exists = await tx.vendor.findFirst({
          where: { householdId: auth.householdId, name: v.name },
        });
        if (!exists) {
          await tx.vendor.create({
            data: { householdId: auth.householdId, ...v },
          });
          vendorsCreated++;
        }
      }
      for (const m of parsed.data.methods) {
        const exists = await tx.paymentMethod.findFirst({
          where: { householdId: auth.householdId, name: m.name },
        });
        if (!exists) {
          await tx.paymentMethod.create({
            data: { householdId: auth.householdId, ...m },
          });
          methodsCreated++;
        }
      }

      const created = { categoriesCreated, vendorsCreated, methodsCreated };
      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "data",
        entityType: "import",
        entityId: auth.householdId,
        action: "IMPORT_APPLIED",
        subject: "Own-format data import",
        after: created,
      }, tx);
      return created;
    });

    return { applied: true, ...counts };
  }

  // ---- CONSISTENT SQLITE BACKUP & RESTORE (FR-074, NFR-04) ----

  async createBackup(auth: AuthContext, dto: CreateBackupDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const env = getEnv();
    const backupDir = resolve(env.BACKUP_DIR);
    mkdirSync(backupDir, { recursive: true });

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const rawSnapshotPath = join(backupDir, `kost-backup-${stamp}.sqlite`);
    const safeSqlPath = rawSnapshotPath.replace(/'/g, "''");

    // Consistent WAL-safe SQLite snapshot via VACUUM INTO (never copies a live .db file directly)
    await this.prisma.$executeRawUnsafe(`VACUUM INTO '${safeSqlPath}';`);

    let finalPath = rawSnapshotPath;
    let isEncrypted = false;
    const rawBuf = readFileSync(rawSnapshotPath);

    // Verify SQLite magic header on generated snapshot
    if (rawBuf.subarray(0, 16).toString("ascii") !== SQLITE_HEADER) {
      unlinkSync(rawSnapshotPath);
      throw new DomainException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        "BACKUP_INTEGRITY_FAILED",
        "Generated backup failed SQLite header validation.",
      );
    }

    let finalBuf: Buffer = rawBuf;
    if (dto.password) {
      finalBuf = encryptBufferWithPassword(rawBuf, dto.password);
      finalPath = `${rawSnapshotPath}.kostenc`;
      writeFileSync(finalPath, finalBuf);
      unlinkSync(rawSnapshotPath);
      isEncrypted = true;
    }

    const checksumSha256 = createHash("sha256").update(finalBuf).digest("hex");
    const sizeBytes = BigInt(statSync(finalPath).size);

    const record = await this.prisma.backupRecord.create({
      data: {
        householdId: auth.householdId,
        fileName: basename(finalPath),
        filePath: finalPath,
        sizeBytes,
        checksumSha256,
        isEncrypted,
        trigger: dto.trigger ?? "MANUAL",
        schemaVersion: SCHEMA_VERSION,
        status: "COMPLETED",
        createdByUserId: auth.userId,
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "BACKUP_CREATED",
      metadata: {
        backupId: record.id,
        fileName: record.fileName,
        isEncrypted,
        checksumSha256,
      },
    });

    return record;
  }

  async listBackups(auth: AuthContext) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const items = await this.prisma.backupRecord.findMany({
      where: { householdId: auth.householdId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return { items };
  }

  async getBackupFileForDownload(auth: AuthContext, backupId: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const rec = await this.prisma.backupRecord.findUnique({ where: { id: backupId } });
    if (!rec || rec.householdId !== auth.householdId || !existsSync(rec.filePath)) {
      throw new DomainException(HttpStatus.NOT_FOUND, "BACKUP_NOT_FOUND", "Backup file not found.");
    }

    const buffer = readFileSync(rec.filePath);
    const actualChecksum = createHash("sha256").update(buffer).digest("hex");
    if (actualChecksum !== rec.checksumSha256) {
      throw new DomainException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        "BACKUP_CHECKSUM_MISMATCH",
        "Backup archive failed integrity checksum verification.",
      );
    }

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "BACKUP_DOWNLOADED",
      severity: "WARN",
      metadata: { backupId: rec.id, fileName: rec.fileName },
    });

    return { fileName: rec.fileName, buffer, checksumSha256: rec.checksumSha256 };
  }

  private async validateRestoreArchive(dbPath: string, archive: Buffer): Promise<void> {
    const dir = mkdtempSync(join(dirname(dbPath), ".kost-restore-check-"));
    const file = join(dir, "candidate.sqlite");
    const appliedMigrations = `SELECT migration_name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`;
    try {
      writeFileSync(file, archive, { mode: 0o600 });
      const inspected = new DatabaseSync(file, { readOnly: true });
      try {
        const integrity = inspected.prepare("PRAGMA integrity_check").all();
        const references = inspected.prepare("PRAGMA foreign_key_check").get();
        const candidate = inspected.prepare(appliedMigrations).all();
        const active = await this.prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(appliedMigrations);
        if (integrity.length !== 1 || integrity[0]?.integrity_check !== "ok" || references ||
            candidate.length === 0 || JSON.stringify(candidate) !== JSON.stringify(active)) {
          throw new Error("Incompatible or inconsistent archive");
        }
      } finally {
        inspected.close();
      }
    } catch {
      throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_BACKUP_ARCHIVE", "Backup integrity or schema verification failed.");
    } finally {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        if (existsSync(file + suffix)) unlinkSync(file + suffix);
      }
      rmdirSync(dir);
    }
  }

  async restoreBackup(auth: AuthContext, dto: RestoreBackupDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    if (!dto.confirmRestore) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "RESTORE_CONFIRMATION_REQUIRED",
        "Explicit confirmRestore=true is required to restore the database.",
      );
    }
    return databaseAdmission.runExclusive(() => this.restoreWhileQuiescent(auth, dto));
  }

  private async restoreWhileQuiescent(auth: AuthContext, dto: RestoreBackupDto) {
    let rawArchive: Buffer;
    let encrypted = false;
    if (dto.backupId) {
      const rec = await this.prisma.backupRecord.findUnique({ where: { id: dto.backupId } });
      if (!rec || rec.householdId !== auth.householdId || !existsSync(rec.filePath)) {
        throw new DomainException(HttpStatus.NOT_FOUND, "BACKUP_NOT_FOUND", "Backup not found.");
      }
      rawArchive = readFileSync(rec.filePath);
      if (createHash("sha256").update(rawArchive).digest("hex") !== rec.checksumSha256) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_BACKUP_ARCHIVE", "Backup checksum mismatch.");
      }
      encrypted = rec.isEncrypted;
    } else if (dto.archiveBase64) {
      rawArchive = Buffer.from(dto.archiveBase64, "base64");
      encrypted = rawArchive.subarray(0, 8).toString("ascii") === "KOSTENC1";
    } else {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "BACKUP_SOURCE_REQUIRED",
        "Provide either backupId or archiveBase64.",
      );
    }

    let sqliteBuffer = rawArchive;
    if (encrypted) {
      if (!dto.password) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "BACKUP_PASSWORD_REQUIRED",
          "Backup archive is encrypted; password is required.",
        );
      }
      sqliteBuffer = decryptBufferWithPassword(rawArchive, dto.password);
    }

    if (sqliteBuffer.subarray(0, 16).toString("ascii") !== SQLITE_HEADER) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_BACKUP_ARCHIVE",
        "Archive is not a valid SQLite database backup.",
      );
    }

    const dbPath = resolveSqliteDbFilePath();
    await this.validateRestoreArchive(dbPath, sqliteBuffer);

    // 1. Pre-restore safety backup after validation and before any mutation
    const preRestore = await this.createBackup(auth, { trigger: "PRE_RESTORE" });

    // 2. Build a ready-to-serve copy beside the live file. One rename is the commit point.
    const staging = mkdtempSync(join(dirname(dbPath), ".kost-restore-swap-"));
    const candidate = join(staging, "candidate.sqlite");
    const previous = join(staging, "previous.sqlite");
    let disconnected = false;
    let swapped = false;
    let recovered = true;
    try {
      writeFileSync(candidate, sqliteBuffer, { mode: 0o600, flush: true });
      await prepareRestoreCandidate(candidate, {
        keepSessionId: auth.sessionId,
        record: async (db) => {
          const householdId = (await db.household.findUnique({
            where: { id: auth.householdId }, select: { id: true },
          }))?.id ?? null;
          // Keep the safety backup listed after the restore.
          if (householdId) await db.backupRecord.create({ data: preRestore });
          await db.securityEvent.create({
            data: {
              householdId,
              actorUserId: auth.userId,
              actorName: auth.displayName,
              eventType: "BACKUP_RESTORED",
              severity: "HIGH",
              metadataJson: JSON.stringify({
                restoredFromBackupId: dto.backupId ?? "uploaded-archive",
                preRestoreSafetyBackupId: preRestore.id,
              }),
            },
          });
        },
      });

      // Fold the WAL into the live file so that it alone is the complete prior state.
      await this.prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE);");
      disconnected = true;
      await this.prisma.$disconnect();
      copyFileSync(dbPath, previous);
      removeSidecars(dbPath);
      renameSync(candidate, dbPath);
      swapped = true;

      await this.prisma.$connect();
      await this.prisma.configureSqlitePragmas();
      const integrity = await this.prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>(
        "PRAGMA integrity_check;",
      );
      if (integrity[0]?.integrity_check !== "ok") {
        throw new Error("Restored database failed PRAGMA integrity_check");
      }
      await this.prisma.household.count();

      return {
        restored: true,
        preRestoreBackupId: preRestore.id,
        integrity: "ok",
      };
    } catch (err: unknown) {
      this.logger.error("Restore failed", { error: err instanceof Error ? err.name : "UnknownError" });
      if (disconnected) {
        recovered = false;
        await this.prisma.$disconnect();
        if (swapped) {
          removeSidecars(dbPath);
          renameSync(previous, dbPath);
        }
        await this.prisma.$connect();
        await this.prisma.configureSqlitePragmas();
        recovered = true;
      }
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "RESTORE_FAILED_ROLLED_BACK",
        "Restore failed. The data from before the restore is unchanged.",
      );
    } finally {
      // If rollback itself failed, the prior database stays here for the operator.
      if (recovered) {
        for (const file of [candidate, previous]) {
          if (existsSync(file)) unlinkSync(file);
        }
        rmdirSync(staging);
      }
    }
  }

  async getSystemStatus(auth: AuthContext) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const [dbHealth, lastBackup, recentJobs, settings] = await Promise.all([
      this.prisma.checkHealth(),
      this.prisma.backupRecord.findFirst({
        where: { householdId: auth.householdId, status: "COMPLETED" },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.backgroundJobRun.findMany({
        orderBy: { startedAt: "desc" },
        take: 10,
      }),
      this.prisma.householdSettings.findUnique({
        where: { householdId: auth.householdId },
      }),
    ]);

    return {
      version: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      memoryUsageBytes: process.memoryUsage().rss,
      database: dbHealth,
      maintenanceMode: Boolean(settings?.maintenanceMode),
      lastSuccessfulBackup: lastBackup,
      recentJobs,
    };
  }
}
