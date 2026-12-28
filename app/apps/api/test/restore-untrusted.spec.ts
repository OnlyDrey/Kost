import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configuredBackupKeys, decryptBackup, encryptBackup } from "../src/modules/data/backup-crypto";
import { RestoreSchemaError, verifyRestoreDatabase } from "../src/modules/data/restore-schema";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const root = resolve(__dirname, "..");

/** Also a database that this server has sealed is untrusted: only the schema Kost's own migrations make is accepted. */
describe("restore schema validation", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let good: string;
  let cases = 0;
  const api = () => request(ctx.app.getHttpServer());
  const restore = (body: object) => api().post("/api/v1/backups/restore").set(auth).send({ confirmRestore: true, ...body });
  const marks = () => ctx.prisma.category.count({ where: { name: "Fixture marker" } });

  const sealed = (file: string) => encryptBackup(readFileSync(file), configuredBackupKeys().active!).toString("base64");

  /** A copy of a genuine backup, changed by `sql`. */
  function variant(sql: string): string {
    const file = join(ctx.tempDir, `variant-${++cases}.sqlite`);
    copyFileSync(good, file);
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    // A hostile file is not written through Node, which by default protects the schema table.
    (db as unknown as { enableDefensive?: (on: boolean) => void }).enableDefensive?.(false);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
    return file;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Schema fixture", adminDisplayName: "Fixture Owner", adminUsername: "schema_owner",
        adminPassword: "Synthetic-only-schema-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    const made = await api().post("/api/v1/backups").set(auth).send({}).expect(201);
    const record = await ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id: made.body.id as string } });
    good = join(ctx.tempDir, "good.sqlite");
    writeFileSync(good, decryptBackup(readFileSync(record.filePath), configuredBackupKeys().all));
    await api().post("/api/v1/registers/categories").set(auth).send({ name: "Fixture marker" }).expect(201);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("accepts a database exactly as the application made it", () => {
    expect(verifyRestoreDatabase(good).length).toBeGreaterThan(0);
  });

  it.each([
    ["an unexpected table", "CREATE TABLE planted (value TEXT)"],
    ["an unexpected column", "ALTER TABLE households ADD COLUMN planted TEXT"],
    ["an unexpected index", "CREATE INDEX planted ON categories(name)"],
    ["an unexpected view", "CREATE VIEW planted AS SELECT * FROM users"],
    ["an unexpected trigger", "CREATE TRIGGER planted AFTER INSERT ON sessions BEGIN UPDATE users SET is_active = 1; END"],
    ["a trigger on the migration history", "CREATE TRIGGER planted AFTER INSERT ON _prisma_migrations BEGIN SELECT 1; END"],
    ["an extra migration history column", "ALTER TABLE _prisma_migrations ADD COLUMN planted TEXT"],
    ["a virtual table", "CREATE VIRTUAL TABLE planted USING fts5(value)"],
    ["statistics tables", "ANALYZE"],
    ["a missing index", "DROP INDEX expense_payments_household_id_accounting_period_key_idx"],
    ["a missing table", "DROP TABLE audit_events"],
    ["a changed constraint", `PRAGMA writable_schema=ON;
      UPDATE sqlite_schema SET sql = replace(sql, 'NOT NULL', '') WHERE name = 'households'`],
    ["a redefined index", `DROP INDEX expense_payments_household_id_accounting_period_key_idx;
      CREATE INDEX expense_payments_household_id_accounting_period_key_idx ON expense_payments(household_id)`],
    ["a changed checksum", "UPDATE _prisma_migrations SET checksum = 'x' WHERE migration_name LIKE '%_init'"],
    ["an unknown migration", `INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
      VALUES ('x', 'x', '29990101000000_future', datetime('now'), 1)`],
    ["an unfinished migration", "UPDATE _prisma_migrations SET finished_at = NULL WHERE migration_name LIKE '%_totp%'"],
    ["a gap in the migrations", "DELETE FROM _prisma_migrations WHERE migration_name LIKE '%_setup_activation'"],
    ["no migration history", "DROP TABLE _prisma_migrations"],
    ["a broken reference", "UPDATE sessions SET user_id = 'nobody'"],
  ])("refuses %s and changes nothing", async (_name, sql) => {
    const file = variant(sql);
    const before = createHash("sha256").update(readFileSync(file)).digest("hex");
    expect(() => verifyRestoreDatabase(file)).toThrow(RestoreSchemaError);
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(before);
    const refused = await restore({ archiveBase64: sealed(file) });
    expect([refused.status, refused.body.code]).toEqual([400, "INVALID_BACKUP_ARCHIVE"]);
    expect(await marks()).toBe(1);
  });

  it("says from the command line, before it is needed, whether a file would be accepted", () => {
    const windows = process.platform === "win32";
    const check = (file: string) => execFileSync(join(root, "node_modules", ".bin", windows ? "tsx.cmd" : "tsx"),
      [join(root, "src", "cli", "verify-db.ts"), "--file", file, "--restorable"],
      { cwd: root, encoding: "utf8", shell: windows, stdio: "pipe" });
    expect(check(good)).toContain("A restore would accept this database");
    expect(() => check(variant("CREATE TABLE planted (value TEXT)"))).toThrow(/unexpected table/);
  }, 60_000);

  it("refuses something that is not a database", () => {
    const file = join(ctx.tempDir, "noise.sqlite");
    writeFileSync(file, Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(8000, 7)]));
    expect(() => verifyRestoreDatabase(file)).toThrow(RestoreSchemaError);
  });

  it("accepts a backup from an earlier version only where nothing is installed yet", async () => {
    // What an earlier build made: the schema of the first migrations only.
    const migrations = readdirSync(join(root, "prisma", "migrations")).filter((name) => /^\d/.test(name)).sort();
    // Applied by Prisma itself from a copy holding only those migrations.
    const earlier = mkdtempSync(join(ctx.tempDir, "earlier-"));
    copyFileSync(join(root, "prisma", "schema.prisma"), join(earlier, "schema.prisma"));
    for (const name of migrations.slice(0, 4)) {
      mkdirSync(join(earlier, "migrations", name), { recursive: true });
      copyFileSync(join(root, "prisma", "migrations", name, "migration.sql"),
        join(earlier, "migrations", name, "migration.sql"));
    }
    copyFileSync(join(root, "prisma", "migrations", "migration_lock.toml"), join(earlier, "migrations", "migration_lock.toml"));
    const older = join(earlier, "older.sqlite");
    const windows = process.platform === "win32";
    execFileSync(join(root, "node_modules", ".bin", windows ? "prisma.cmd" : "prisma"),
      ["migrate", "deploy", "--schema", join(earlier, "schema.prisma")],
      { cwd: root, stdio: "pipe", shell: windows, env: { ...process.env, DATABASE_URL: `file:${older.replace(/\\/g, "/")}` } });
    expect(verifyRestoreDatabase(older)).toEqual(migrations.slice(0, 4));
    const refused = await restore({ archiveBase64: sealed(older) });
    expect([refused.status, refused.body.code]).toEqual([400, "INVALID_BACKUP_ARCHIVE"]);
  });
});
