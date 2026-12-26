import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** The migrations this version ships. The path is the same from `src` and `dist`. */
const MIGRATIONS_DIR = resolve(__dirname, "../../../prisma/migrations");

/** Prisma's own bookkeeping table, which no migration file declares. */
const MIGRATION_TABLE = "_prisma_migrations";
const MIGRATION_COLUMNS = [
  "applied_steps_count", "checksum", "finished_at", "id", "logs", "migration_name", "rolled_back_at", "started_at",
];

/** Why a database was refused. The text names schema objects only, never stored data. */
export class RestoreSchemaError extends Error {}

interface Migration { name: string; sql: string }
interface SchemaObject { type: string; name: string; table: string; sql: string }

function shippedMigrations(): Migration[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(MIGRATIONS_DIR, name, "migration.sql"), "utf8") }));
}

/** A checkout may hold either line ending, and Prisma records the checksum of the one it applied. */
function checksums(sql: string): string[] {
  const unix = sql.replace(/\r\n/g, "\n");
  return [unix, unix.replace(/\n/g, "\r\n")].map((text) => createHash("sha256").update(text).digest("hex"));
}

const SQL_TOKEN = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[\p{L}\p{N}_$]+|./gu;

/** A statement without its layout and comments, so that only what SQLite acts on is compared. */
function statementTokens(sql: string | null): string {
  return (sql?.match(SQL_TOKEN) ?? []).filter((token) => !/^(\s|--|\/\*)/.test(token)).join("\u0000");
}

function schemaObjects(db: DatabaseSync): Map<string, SchemaObject> {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema").all() as
    Array<{ type: string; name: string; tbl_name: string; sql: string | null }>;
  return new Map(rows.filter((row) => row.tbl_name !== MIGRATION_TABLE).map((row) =>
    [`${row.type} ${row.name}`, { type: row.type, name: row.name, table: row.tbl_name, sql: statementTokens(row.sql) }]));
}

/** The schema that exactly these migrations produce, built in memory. */
function expectedSchema(applied: Migration[]): Map<string, SchemaObject> {
  const db = new DatabaseSync(":memory:");
  try {
    for (const migration of applied) db.exec(migration.sql);
    return schemaObjects(db);
  } finally {
    db.close();
  }
}

/** The migrations the database says it holds: an unbroken run from the first one this version ships. */
function appliedMigrations(db: DatabaseSync): Migration[] {
  const table = db.prepare("SELECT type FROM sqlite_schema WHERE name = ?").get(MIGRATION_TABLE);
  if (table?.["type"] !== "table") throw new RestoreSchemaError("It has no migration history.");
  const extra = db.prepare("SELECT name FROM sqlite_schema WHERE tbl_name = ? AND name <> ? AND sql IS NOT NULL")
    .get(MIGRATION_TABLE, MIGRATION_TABLE);
  const columns = db.prepare("SELECT name FROM pragma_table_xinfo(?)").all(MIGRATION_TABLE)
    .map((column) => String(column["name"])).sort();
  if (extra || columns.join() !== MIGRATION_COLUMNS.join()) {
    throw new RestoreSchemaError("Its migration history is not the one Kost writes.");
  }
  const rows = db.prepare(`SELECT migration_name, checksum, finished_at, rolled_back_at FROM ${MIGRATION_TABLE}`).all();
  const shipped = shippedMigrations();
  const byName = new Map(shipped.map((migration) => [migration.name, migration]));
  const applied = new Set<string>();
  for (const row of rows) {
    const name = String(row["migration_name"]);
    const migration = byName.get(name);
    if (!migration) throw new RestoreSchemaError("It holds a migration this version does not ship.");
    if (row["rolled_back_at"] !== null) continue;
    if (row["finished_at"] === null) throw new RestoreSchemaError("It holds an unfinished migration.");
    if (applied.has(name)) throw new RestoreSchemaError("It records a migration twice.");
    if (!checksums(migration.sql).includes(String(row["checksum"]))) {
      throw new RestoreSchemaError("A migration in it differs from the one this version ships.");
    }
    applied.add(name);
  }
  const run = shipped.slice(0, applied.size);
  if (!applied.size || run.some((migration) => !applied.has(migration.name))) {
    throw new RestoreSchemaError("Its migration history is empty or has gaps.");
  }
  return run;
}

/**
 * Treats a database that is about to be restored as untrusted. Its schema must be
 * exactly what its own migration history produces — no other table, column, index,
 * view or trigger — before any row is read, and its rows must then pass SQLite's
 * integrity and reference checks. Returns the names of the applied migrations.
 */
export function verifyRestoreDatabase(file: string): string[] {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    // Nothing named by the file's own schema may call a function of consequence.
    db.exec("PRAGMA trusted_schema=OFF");
    const actual = schemaObjects(db);
    const applied = appliedMigrations(db);
    const expected = expectedSchema(applied);
    for (const [key, object] of actual) {
      const wanted = expected.get(key);
      if (!wanted) throw new RestoreSchemaError(`It holds an unexpected ${object.type}.`);
      if (wanted.sql !== object.sql || wanted.table !== object.table) {
        throw new RestoreSchemaError(`Its ${key} is not as Kost defines it.`);
      }
    }
    for (const key of expected.keys()) {
      if (!actual.has(key)) throw new RestoreSchemaError(`It lacks the ${key}.`);
    }
    const integrity = db.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0]?.["integrity_check"] !== "ok") {
      throw new RestoreSchemaError("SQLite reports that it is damaged.");
    }
    if (db.prepare("PRAGMA foreign_key_check").get()) throw new RestoreSchemaError("It holds broken references.");
    return applied.map((migration) => migration.name);
  } catch (error) {
    if (error instanceof RestoreSchemaError) throw error;
    throw new RestoreSchemaError("It is not a readable database.");
  } finally {
    db?.close();
  }
}
