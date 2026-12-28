import { createHash } from "crypto";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  renameSync,
  mkdtempSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { basename, dirname, join, resolve } from "path";
import { Readable } from "node:stream";
import { HttpStatus, Injectable, type OnModuleInit } from "@nestjs/common";
import type { BackupRecord } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { StructuredLogger } from "../../common/logger";
import { databaseAdmission } from "../../common/maintenance-admission";
import { getEnv } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { SecurityEventsService } from "../security/security-events.service";
import {
  BackupKeyError,
  backupKeyId,
  configuredBackupKeys,
  decryptBackup,
  encryptBackup,
  requireActiveKey,
} from "./backup-crypto";
import { BackupSetError, bundleChunks, bundleHeader, filePart, signManifest, type FilePart } from "./backup-bundle";
import {
  backupAvailability, countMissingUploads, removeAbandonedBackupWork, restoreUploadSet,
  sealedBackup, sqliteFilePath, uploadsDirFor, writeBackupSet, type Seal,
} from "./backup-files";
import { openBackupForRestore, removeAbandonedRestoreWork, restoreWorkDirectory } from "./restore-input";
import { jobStatuses } from "../notifications/job-status";
import type { BackupEncryptionDto, CreateBackupDto, RestoreBackupDto, RestoreUploadDto } from "./data.dto";
import { prepareRestoreCandidate } from "./restore-candidate";
import { RestoreSchemaError, verifyRestoreDatabase } from "./restore-schema";
import { BACKUP_SCHEMA_VERSION } from "./backup-format";
import { APP_VERSION } from "../../common/version";

const SCHEMA_VERSION = BACKUP_SCHEMA_VERSION;

/** Where the backup to restore is, before it has been opened or checked. */
type RestoreSource =
  | { backupId: string }
  | { archive: (workDirectory: string) => string };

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
export class DataManagementService implements OnModuleInit {
  private readonly logger = new StructuredLogger();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Nothing is being restored yet, so what an interrupted restore left can go. */
  onModuleInit(): void {
    const database = sqliteFilePath();
    if (database) removeAbandonedRestoreWork(dirname(database));
  }

  // ---- VERSIONED OWN-FORMAT EXPORT & IMPORT (FR-065) ----

  async exportOwnFormat(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "data", action: "export" });
    // Each kind of record by the right to read that kind, as its own list does (B4).
    const exportable = (module: string) => this.authz.getReadableGroupIds(auth, module, { module: "data", action: "export" });
    const [readableGroups, expenseGroups, loanGroups, templateGroups, registers] = await Promise.all([
      exportable("groups"), exportable("expenses"), exportable("loans"), exportable("templates"),
      this.authz.hasPermission(auth, { module: "registers", action: "read" }),
    ]);
    const register = { where: { householdId: auth.householdId, isArchived: false, ...(registers ? {} : { id: { in: [] } }) } };

    const [categories, vendors, methods, groups, templates, expenses, loans] =
      await Promise.all([
        this.prisma.category.findMany(register),
        this.prisma.vendor.findMany(register),
        this.prisma.paymentMethod.findMany(register),
        this.prisma.financialGroup.findMany({
          where: { householdId: auth.householdId, id: { in: readableGroups } },
        }),
        this.prisma.expenseTemplate.findMany({
          where: { householdId: auth.householdId, groupId: { in: templateGroups } },
        }),
        this.prisma.expense.findMany({
          where: { householdId: auth.householdId, groupId: { in: expenseGroups } },
          include: { lines: true, allocations: true, payments: true },
        }),
        this.prisma.loan.findMany({
          where: { householdId: auth.householdId, groupId: { in: loanGroups } },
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
    return this.backupView(await this.writeBackup(auth, dto));
  }

  /** What the application says about a backup: not where it lies on the server, but whether it can be fetched. */
  private backupView({ filePath, ...record }: BackupRecord) {
    return { ...record, availability: backupAvailability(filePath) };
  }

  private async writeBackup(auth: AuthContext, dto: CreateBackupDto): Promise<BackupRecord> {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const backupDir = resolve(getEnv().BACKUP_DIR);
    const settings = await this.prisma.householdSettings.findUnique({
      where: { householdId: auth.householdId }, select: { backupEncryptionEnabled: true },
    });
    let seal: Seal | undefined;
    if (settings?.backupEncryptionEnabled) {
      const keys = this.withBackupKey(() => configuredBackupKeys());
      const key = this.withBackupKey(() => requireActiveKey(keys));
      seal = { seal: (plain) => encryptBackup(plain, key), open: (sealed) => decryptBackup(sealed, keys.all) };
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const finalPath = join(backupDir, `kost-backup-${stamp}.sqlite${seal ? ".kostenc" : ""}`);
    const stagingParent = dirname(resolveSqliteDbFilePath());
    mkdirSync(backupDir, { recursive: true });
    removeAbandonedBackupWork(stagingParent, backupDir);
    // Consistent WAL-safe SQLite snapshot via VACUUM INTO (never copies a live .db file directly),
    // with the uploaded images beside it.
    const written = await writeBackupSet(this.prisma, finalPath, {
      stagingParent, seal, uploadDir: resolve(getEnv().UPLOAD_DIR),
    });
    const isEncrypted = Boolean(seal);
    const checksumSha256 = written.sha256;
    const sizeBytes = BigInt(written.sizeBytes);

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
        uploadedFiles: written.uploads,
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
    return { items: items.map((item) => this.backupView(item)) };
  }

  /**
   * Only what the server's own key has sealed leaves through the application, so an administrator
   * gets a safe copy and not everybody's private finances (B1). The setting for new backups has no
   * say here, and a readable backup stays for the server operator.
   */
  async getBackupFileForDownload(auth: AuthContext, backupId: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const rec = await this.prisma.backupRecord.findUnique({ where: { id: backupId } });
    if (!rec || rec.householdId !== auth.householdId || !existsSync(rec.filePath)) {
      throw new DomainException(HttpStatus.NOT_FOUND, "BACKUP_NOT_FOUND", "Backup file not found.");
    }

    const mismatch = () => new DomainException(
      HttpStatus.INTERNAL_SERVER_ERROR,
      "BACKUP_CHECKSUM_MISMATCH",
      "Backup archive failed integrity checksum verification.",
    );
    // A download carries the images saved with the backup, so it is complete away from the server.
    let saved: ReturnType<typeof sealedBackup>;
    try {
      saved = this.withBackupKey(() => sealedBackup(rec.filePath, configuredBackupKeys().all));
    } catch (error) {
      if (error instanceof BackupSetError && error.code === "BACKUP_PASSWORD_REQUIRED") saved = null;
      else if (error instanceof DomainException) throw error;
      else throw mismatch();
    }
    if (!saved) {
      await this.securityEvents.record({
        householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
        eventType: "BACKUP_DOWNLOAD_DENIED", severity: "WARN", metadata: { backupId: rec.id, because: "BACKUP_SERVER_ONLY" },
      });
      throw new DomainException(HttpStatus.CONFLICT, "BACKUP_SERVER_ONLY",
        "This backup is not sealed with the server's key, so it can only be fetched on the server.");
    }
    if (saved.database.sha256 !== rec.checksumSha256) throw mismatch();
    const download = await this.downloadOf(rec.filePath, rec.fileName, saved);

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "BACKUP_DOWNLOADED",
      severity: "WARN",
      metadata: { backupId: rec.id, fileName: rec.fileName },
    });

    return download;
  }

  /** The database file alone, or one authenticated file holding it and its images. */
  private async downloadOf(
    path: string, fileName: string, saved: NonNullable<ReturnType<typeof sealedBackup>>,
  ) {
    const { database } = saved;
    if (!saved.files.length) {
      return {
        fileName, sizeBytes: database.size, checksumSha256: database.sha256,
        stream: (): Readable => createReadStream(path),
      };
    }
    const parts: FilePart[] = saved.files.map((file) => ({ path: file.path, ...filePart(file.source) }));
    // Sets written before manifests were signed are signed as they are sent.
    const signed = saved.signed ?? signManifest({ database, files: parts });
    const sources = [path, ...saved.files.map((file) => file.source)];
    const hash = createHash("sha256");
    for await (const chunk of bundleChunks(signed, sources)) hash.update(chunk);
    return {
      fileName: `${fileName}.kostset`,
      sizeBytes: bundleHeader(signed).length + parts.reduce((total, part) => total + part.size, database.size),
      checksumSha256: hash.digest("hex"),
      stream: (): Readable => Readable.from(bundleChunks(signed, sources), { objectMode: false }),
    };
  }

  /** Key problems reach the administrator as a stable code, never with key material. */
  private withBackupKey<T>(run: () => T): T {
    try {
      return run();
    } catch (err) {
      if (!(err instanceof BackupKeyError)) throw err;
      const status = err.code === "BACKUP_ENCRYPTION_KEY_MISSING" ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST;
      throw new DomainException(status, err.code, err.message);
    }
  }

  private encryptionState(enabled: boolean) {
    let active: Buffer | undefined;
    try {
      active = configuredBackupKeys().active;
    } catch {
      active = undefined;
    }
    return { enabled, keyConfigured: Boolean(active), keyId: active ? backupKeyId(active).toString("hex") : null };
  }

  async setBackupEncryption(auth: AuthContext, dto: BackupEncryptionDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    if (dto.enabled) {
      this.withBackupKey(() => requireActiveKey());
    } else if (!dto.acknowledgeUnencrypted) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "ENCRYPTION_ACKNOWLEDGEMENT_REQUIRED",
        "Confirm that new backups will be readable by anyone who can read the files.",
      );
    }
    await this.prisma.atomic(async (tx) => {
      const settings = await tx.householdSettings.findUniqueOrThrow({ where: { householdId: auth.householdId } });
      if (settings.backupEncryptionEnabled === dto.enabled) return;
      await tx.householdSettings.update({
        where: { householdId: auth.householdId },
        data: { backupEncryptionEnabled: dto.enabled, version: { increment: 1 } },
      });
      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "settings",
        entityType: "household_settings",
        entityId: settings.id,
        action: "UPDATE",
        subject: dto.enabled ? "Backup encryption turned on" : "Backup encryption turned off",
        before: { backupEncryptionEnabled: settings.backupEncryptionEnabled },
        after: { backupEncryptionEnabled: dto.enabled },
      }, tx);
    });
    return this.encryptionState(dto.enabled);
  }

  /** The uploaded database is untrusted: nothing about it is assumed before it is proven. */
  async restoreBackup(auth: AuthContext, dto: RestoreBackupDto) {
    const { backupId, archiveBase64 } = dto;
    const source: RestoreSource | undefined = backupId ? { backupId } : archiveBase64 ? {
      archive: (workDirectory) => {
        const file = join(workDirectory, "archive");
        writeFileSync(file, Buffer.from(archiveBase64, "base64"), { mode: 0o600 });
        return file;
      },
    } : undefined;
    return this.restoreFrom(auth, source, dto.confirmRestore, dto.password);
  }

  /** `file` is the upload as received; its interceptor removes it afterwards. */
  async restoreUploadedBackup(auth: AuthContext, file: string | undefined, dto: RestoreUploadDto) {
    return this.restoreFrom(auth, file ? { archive: () => file } : undefined, dto.confirmRestore === "true", undefined);
  }

  private async restoreFrom(
    auth: AuthContext, source: RestoreSource | undefined, confirmed: boolean, password: string | undefined,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    if (!confirmed) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "RESTORE_CONFIRMATION_REQUIRED",
        "Explicit confirmRestore=true is required to restore the database.",
      );
    }
    if (!source) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "BACKUP_SOURCE_REQUIRED",
        "Provide a backupId or a backup file.",
      );
    }
    return databaseAdmission.runExclusive(async () => {
      const dbPath = resolveSqliteDbFilePath();
      // Readable copies of the incoming backup live here, on the data volume, for this restore only.
      const workDirectory = restoreWorkDirectory(dirname(dbPath), "incoming");
      try {
        return await this.restoreWhileQuiescent(auth, source, password, dbPath, workDirectory);
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    });
  }

  /** Opens and validates the incoming backup. Nothing outside the work directory changes. */
  private async openIncoming(
    auth: AuthContext, source: RestoreSource, password: string | undefined, workDirectory: string,
  ) {
    let file: string;
    let set: string | undefined;
    if ("backupId" in source) {
      const rec = await this.prisma.backupRecord.findUnique({ where: { id: source.backupId } });
      if (!rec || rec.householdId !== auth.householdId || !existsSync(rec.filePath)) {
        throw new DomainException(HttpStatus.NOT_FOUND, "BACKUP_NOT_FOUND", "Backup not found.");
      }
      if (filePart(rec.filePath).sha256 !== rec.checksumSha256) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_BACKUP_ARCHIVE", "Backup checksum mismatch.");
      }
      file = rec.filePath;
      set = uploadsDirFor(rec.filePath);
    } else {
      file = source.archive(workDirectory);
    }

    try {
      // What lies on the server was written there by Kost or its operator; a file that is sent must be proven.
      const incoming = openBackupForRestore({ file, set, password, fromServerOnly: !("backupId" in source) }, workDirectory);
      const applied = verifyRestoreDatabase(incoming.database);
      const active = await this.prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
        `SELECT migration_name FROM _prisma_migrations
          WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
      );
      if (JSON.stringify(applied) !== JSON.stringify(active.map((row) => row.migration_name))) {
        throw new RestoreSchemaError("It is from another database version.");
      }
      return incoming;
    } catch (err) {
      if (err instanceof DomainException) throw err;
      if (err instanceof BackupKeyError) return this.withBackupKey(() => { throw err; });
      if (err instanceof BackupSetError && err.code === "BACKUP_NOT_FROM_SERVER") {
        await this.securityEvents.record({
          householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
          eventType: "BACKUP_RESTORE_DENIED", severity: "WARN", metadata: { because: err.code },
        });
      }
      if (err instanceof BackupSetError) throw new DomainException(HttpStatus.BAD_REQUEST, err.code, err.message);
      this.logger.warn("Restore refused", { reason: err instanceof RestoreSchemaError ? err.message : "unreadable" });
      throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_BACKUP_ARCHIVE",
        err instanceof RestoreSchemaError ? `The backup was not restored. ${err.message}` : "Backup verification failed.");
    }
  }

  private async restoreWhileQuiescent(
    auth: AuthContext, source: RestoreSource, password: string | undefined, dbPath: string, workDirectory: string,
  ) {
    const incoming = await this.openIncoming(auth, source, password, workDirectory);
    const uploadDir = resolve(getEnv().UPLOAD_DIR);

    const current = await this.prisma.householdSettings.findUnique({
      where: { householdId: auth.householdId }, select: { backupEncryptionEnabled: true },
    });

    // 1. Pre-restore safety backup after validation and before any mutation
    const preRestore = await this.writeBackup(auth, { trigger: "PRE_RESTORE" });

    // 2. Build a ready-to-serve copy beside the live file. One rename is the commit point.
    const staging = mkdtempSync(join(dirname(dbPath), ".kost-restore-swap-"));
    const candidate = join(staging, "candidate.sqlite");
    const previous = join(staging, "previous.sqlite");
    let disconnected = false;
    let swapped = false;
    let recovered = true;
    try {
      copyFileSync(incoming.database, candidate);
      const missingUploads = countMissingUploads(candidate, incoming.files, uploadDir);
      await prepareRestoreCandidate(candidate, {
        accounts: {
          users: await this.prisma.user.findMany({ include: { totpSecret: true, recoveryCodes: true } }),
          restoredByUserId: auth.userId,
          session: await this.prisma.session.findUnique({ where: { id: auth.sessionId } }),
        },
        installed: dbPath,
        backupEncryptionEnabled: current?.backupEncryptionEnabled,
        throttles: await this.prisma.authThrottle.findMany({ where: { expiresAt: { gt: new Date() } } }),
        neverHadAccount: (await this.prisma.participant.findMany({ where: { neverHadAccount: true, user: null }, select: { id: true } })).map((row) => row.id),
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
                restoredFromBackupId: "backupId" in source ? source.backupId : "uploaded-archive",
                preRestoreSafetyBackupId: preRestore.id,
                missingUploads,
              }),
            },
          });
        },
      });

      // Added first: an unused image is harmless if the database step then fails.
      const restoredUploads = restoreUploadSet(incoming.files, uploadDir);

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
        uploads: { restored: restoredUploads, missing: missingUploads },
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
      // Refused before anything changed, and the person can act on the reason.
      if (err instanceof DomainException && !disconnected) throw err;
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
      backupEncryption: this.encryptionState(Boolean(settings?.backupEncryptionEnabled)),
      lastSuccessfulBackup: lastBackup && this.backupView(lastBackup),
      recentJobs,
      jobs: await jobStatuses(this.prisma, {
        householdId: auth.householdId,
        autoPaymentEnabled: Boolean(settings?.autoPaymentEnabled),
      }),
    };
  }
}
