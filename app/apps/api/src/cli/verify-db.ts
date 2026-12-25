/**
 * Reusable operator CLI tool for verifying a SQLite database or backup archive.
 * Checks file existence, SQLite 3 header, SHA-256, PRAGMA integrity_check, and applied Prisma migrations.
 * Strictly read-only with respect to application data; never prints secrets.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:verify-db --file <sqlitePath> [--json]
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "crypto";
import { existsSync, readFileSync, statSync } from "fs";
import { resolve } from "path";
import { PrismaClient } from "@prisma/client";

const SQLITE_HEADER = "SQLite format 3\0";

export interface DbVerificationReport {
  ok: boolean;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  sqliteHeaderValid: boolean;
  integrityCheck: string;
  appliedMigrations: string[];
  latestMigration: string | null;
  failedMigrations: string[];
  error?: string;
}

export async function verifySqliteFile(filePath: string): Promise<DbVerificationReport> {
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    return {
      ok: false,
      filePath: resolved,
      sizeBytes: 0,
      sha256: "",
      sqliteHeaderValid: false,
      integrityCheck: "missing",
      appliedMigrations: [],
      latestMigration: null,
      failedMigrations: [],
      error: `Database file does not exist: ${resolved}`,
    };
  }

  const stat = statSync(resolved);
  const buf = readFileSync(resolved);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const sqliteHeaderValid =
    buf.length >= 16 && buf.subarray(0, 16).toString("ascii") === SQLITE_HEADER;

  if (!sqliteHeaderValid || stat.size < 4096) {
    return {
      ok: false,
      filePath: resolved,
      sizeBytes: stat.size,
      sha256,
      sqliteHeaderValid,
      integrityCheck: "invalid_header_or_size",
      appliedMigrations: [],
      latestMigration: null,
      failedMigrations: [],
      error: "File is not a valid SQLite 3 database or is unexpectedly small.",
    };
  }

  const normalizedUrl = `file:${resolved.replace(/\\/g, "/")}?connection_limit=1`;
  const prisma = new PrismaClient({
    datasources: { db: { url: normalizedUrl } },
  });

  try {
    await prisma.$connect();
    const res = await prisma.$queryRawUnsafe<Array<{ integrity_check?: string }>>(
      "PRAGMA integrity_check;",
    );
    const integrityCheck = String(res[0]?.integrity_check ?? "failed");

    let appliedMigrations: string[] = [];
    let failedMigrations: string[] = [];
    try {
      const rows = await prisma.$queryRawUnsafe<
        Array<{
          migration_name: string;
          finished_at: string | null;
          rolled_back_at: string | null;
        }>
      >(
        `SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name ASC;`,
      );
      appliedMigrations = rows
        .filter((r) => r.finished_at !== null && r.rolled_back_at === null)
        .map((r) => String(r.migration_name));
      failedMigrations = rows
        .filter((r) => r.finished_at === null && r.rolled_back_at === null)
        .map((r) => String(r.migration_name));
    } catch {
      // Fresh/empty SQLite without _prisma_migrations yet
    }

    const latestMigration = appliedMigrations.length
      ? (appliedMigrations[appliedMigrations.length - 1] ?? null)
      : null;

    const ok = integrityCheck === "ok" && failedMigrations.length === 0;
    return {
      ok,
      filePath: resolved,
      sizeBytes: stat.size,
      sha256,
      sqliteHeaderValid: true,
      integrityCheck,
      appliedMigrations,
      latestMigration,
      failedMigrations,
      ...(ok ? {} : { error: `Verification failed: integrity=${integrityCheck}, failedMigrations=${failedMigrations.length}` }),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      filePath: resolved,
      sizeBytes: stat.size,
      sha256,
      sqliteHeaderValid: true,
      integrityCheck: "error",
      appliedMigrations: [],
      latestMigration: null,
      failedMigrations: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await prisma.$disconnect();
  }
}

/** Aggregate diagnostics for a current-schema copy. Never infer duplicates
 * from names, dates or amounts; imported opening balances can differ. */
export function checkFinancialIntegrity(file: string) {
  const db = new DatabaseSync(resolve(file), { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    const count = (query: string) => Number(db.prepare("SELECT count(*) AS n FROM (" + query + ")").get()?.n);
    const violations = {
      foreignKeys: count("SELECT * FROM pragma_foreign_key_check"),
      orphanPayments: count("SELECT p.id FROM expense_payments p LEFT JOIN expenses e ON e.id=p.expense_id WHERE e.id IS NULL OR e.household_id<>p.household_id"),
      duplicateSources: count("SELECT source_payment_id FROM loan_principal_events WHERE source_payment_id IS NOT NULL GROUP BY source_payment_id HAVING count(*)>1"),
      reversalMismatch: count("SELECT p.id FROM expense_payments p LEFT JOIN payment_reversals r ON p.id=r.payment_id WHERE p.is_reversed<>(r.id IS NOT NULL)"),
      allocationMismatch: count("SELECT e.id FROM expenses e JOIN expense_allocations a ON e.id=a.expense_id WHERE e.is_cancelled=0 GROUP BY e.id HAVING sum(a.share_minor)<>coalesce(e.final_amount_minor,e.expected_amount_minor,0)"),
      impossiblePrivateBalances: count("SELECT l.id FROM private_loans l LEFT JOIN private_loan_payments p ON p.private_loan_id=l.id GROUP BY l.id HAVING l.remaining_principal_minor<0 OR l.remaining_principal_minor+coalesce(sum(p.amount_minor),0)>l.initial_principal_minor"),
    };
    const review = {
      // A nonzero opening adjustment or imported balance needs manual interpretation.
      privateOpeningDifferences: count("SELECT l.id FROM private_loans l LEFT JOIN private_loan_payments p ON p.private_loan_id=l.id GROUP BY l.id HAVING l.remaining_principal_minor+coalesce(sum(p.amount_minor),0)<>l.initial_principal_minor"),
      loanEventDifferences: count("SELECT l.id FROM loans l JOIN loan_principal_events e ON e.loan_id=l.id GROUP BY l.id HAVING l.current_actual_balance_minor+sum(e.amount_minor)<>l.original_principal_minor"),
      missingAllocations: count("SELECT e.id FROM expenses e WHERE is_cancelled=0 AND final_amount_minor>0 AND NOT EXISTS (SELECT 1 FROM expense_allocations a WHERE a.expense_id=e.id)"),
    };
    return { ok: Object.values(violations).every(n => n === 0), violations, review };
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const fileArg = getArg("--file");
  const asJson = args.includes("--json");

  if (!fileArg) {
    process.stderr.write("Usage: cli:verify-db --file <sqlitePath> [--json]\n");
    process.exit(1);
  }

  if (args.includes("--financial")) {
    const result = checkFinancialIntegrity(fileArg);
    process.stdout.write(JSON.stringify(result) + "\\n");
    process.exit(result.ok ? 0 : 1);
  }
  const report = await verifySqliteFile(fileArg);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    process.stdout.write(
      `DB verify: ok=${report.ok} integrity=${report.integrityCheck} size=${report.sizeBytes} migrations=${report.appliedMigrations.length} latest=${report.latestMigration ?? "none"} sha256=${report.sha256}\n`,
    );
  }
  process.exit(report.ok ? 0 : 1);
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`DB verify failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
