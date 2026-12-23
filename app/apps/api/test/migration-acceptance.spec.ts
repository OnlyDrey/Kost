import { execFileSync } from "child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { hashPassword } from "../src/modules/auth/crypto.util";
import {
  createTestApp,
  createTestAppOnExistingDb,
  issueTestSetupHeaders,
} from "./test-app";

const API_ROOT = resolve(__dirname, "..");

function prismaBinPath(): string {
  return process.platform === "win32"
    ? join(API_ROOT, "node_modules", ".bin", "prisma.cmd")
    : join(API_ROOT, "node_modules", ".bin", "prisma");
}

function runPrisma(args: string[], dbUrl: string, cwd = API_ROOT): void {
  execFileSync(prismaBinPath(), args, {
    cwd,
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
    },
    stdio: "pipe",
    shell: process.platform === "win32",
  });
}

describe("Migration acceptance: 20261223070000_participant_names_role_pending_notifications", () => {
  it("upgrades cleanly from the previous accepted schema (ce95478), preserves all data/roles/snapshots, is repeatable, and supports backup & restore", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "kost-mig-upgrade-"));
    const dbPath = join(tempDir, "upgrade.db");
    const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;

    // 1. Build a temporary Prisma folder containing ONLY the 3 migrations present at ce95478
    const prePrismaDir = join(tempDir, "pre-prisma");
    const preMigrationsDir = join(prePrismaDir, "migrations");
    mkdirSync(preMigrationsDir, { recursive: true });
    cpSync(
      join(API_ROOT, "prisma", "migrations", "migration_lock.toml"),
      join(preMigrationsDir, "migration_lock.toml"),
    );
    for (const mig of [
      "20261221120000_init",
      "20261221150000_pd_owner_decisions",
      "20261221223000_setup_activation",
    ]) {
      cpSync(
        join(API_ROOT, "prisma", "migrations", mig),
        join(preMigrationsDir, mig),
        { recursive: true },
      );
    }
    cpSync(
      join(API_ROOT, "prisma", "schema.prisma"),
      join(prePrismaDir, "schema.prisma"),
    );

    let ctx: Awaited<ReturnType<typeof createTestAppOnExistingDb>> | null = null;
    try {
      // Apply ONLY the 3 ce95478 migrations
      runPrisma(
        ["migrate", "deploy", "--schema", join(prePrismaDir, "schema.prisma")],
        dbUrl,
      );

      // 2. Seed realistic pre-upgrade household data directly into the ce95478 schema
      const adminHash = await hashPassword("AndreasLongPassphrase2026");
      const memberHash = await hashPassword("MartaLongPassphrase2026");
      const seedSql = `
        INSERT INTO households (id, name, version, created_at, updated_at)
        VALUES ('hh-1', 'Kåsa Husholdning', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO installation_state (id, household_id, initialized_at)
        VALUES ('singleton', 'hh-1', CURRENT_TIMESTAMP);

        INSERT INTO household_settings (id, household_id, currency_symbol, time_zone, default_language, setup_completed_at, version, updated_at)
        VALUES ('hs-1', 'hh-1', 'kr', 'Europe/Oslo', 'nb', CURRENT_TIMESTAMP, 1, CURRENT_TIMESTAMP);

        INSERT INTO roles (id, household_id, key, name, description, is_system, version, created_at, updated_at) VALUES
          ('role-admin', 'hh-1', 'admin', 'Administrator', 'Full admin', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('role-member', 'hh-1', 'member', 'Member', 'Standard member', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('role-viewer', 'hh-1', 'viewer', 'Viewer', 'Read-only viewer', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO role_grants (id, role_id, module, action, scope_type, effect) VALUES
          ('rg-a1', 'role-admin', '*', '*', 'HOUSEHOLD', 'ALLOW'),
          ('rg-m1', 'role-member', 'expenses', '*', 'GROUP', 'ALLOW'),
          ('rg-m2', 'role-member', 'salaries', '*', 'OWN', 'ALLOW'),
          ('rg-m3', 'role-member', 'audit', 'read', 'OWN', 'ALLOW'),
          ('rg-m4', 'role-member', 'periods', 'read', 'HOUSEHOLD', 'ALLOW');

        INSERT INTO participants (id, household_id, display_name, is_archived, version, created_at, updated_at) VALUES
          ('p-andreas', 'hh-1', 'Andreas RK', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('p-marta', 'hh-1', 'Marta Solberg', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('p-nora', 'hh-1', 'Nora', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO users (id, participant_id, username, username_norm, email, email_norm, password_hash, password_meets_password_only_policy, is_active, failed_login_count, version, created_at, updated_at) VALUES
          ('u-andreas', 'p-andreas', 'andreas', 'andreas', 'andreas@example.test', 'andreas@example.test', '${adminHash}', 1, 1, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('u-marta', 'p-marta', 'marta', 'marta', 'marta@example.test', 'marta@example.test', '${memberHash}', 1, 1, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO user_preferences (id, user_id, language, locale, theme, accent_color, version, updated_at) VALUES
          ('up-andreas', 'u-andreas', 'nb', 'nb-NO', 'dark', '#356953', 1, CURRENT_TIMESTAMP),
          ('up-marta', 'u-marta', 'nb', 'nb-NO', 'light', '#356953', 1, CURRENT_TIMESTAMP);

        INSERT INTO user_roles (id, user_id, role_id, created_at) VALUES
          ('ur-1', 'u-andreas', 'role-admin', CURRENT_TIMESTAMP),
          ('ur-2', 'u-marta', 'role-member', CURRENT_TIMESTAMP);

        INSERT INTO financial_groups (id, household_id, name, description, type, version, created_at, updated_at)
        VALUES ('grp-shared', 'hh-1', 'Felles', '', 'SHARED', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO group_memberships (id, group_id, participant_id, role, status, display_name_snapshot, valid_from, created_at, updated_at) VALUES
          ('gm-1', 'grp-shared', 'p-andreas', 'MANAGER', 'ACTIVE', 'Andreas RK', '2026-11-01', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('gm-2', 'grp-shared', 'p-marta', 'MEMBER', 'ACTIVE', 'Marta Solberg', '2026-11-01', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO salary_profiles (id, household_id, participant_id, employer_name, job_title, version, created_at, updated_at) VALUES
          ('sp-andreas', 'hh-1', 'p-andreas', 'Nordic Tech', 'Engineer', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('sp-marta', 'hh-1', 'p-marta', 'Nordic Care', 'Advisor', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO salary_versions (id, salary_profile_id, valid_from, input_basis, input_amount_minor, gross_annual_minor, tax_percent_bps, reason, created_by_user_id, created_by_name, created_at) VALUES
          ('sv-andreas-1', 'sp-andreas', '2026-11-01', 'ANNUAL', 75000000, 75000000, 3000, 'Initial', 'u-andreas', 'Andreas RK', CURRENT_TIMESTAMP),
          ('sv-marta-1', 'sp-marta', '2026-11-01', 'ANNUAL', 50000000, 50000000, 2800, 'Initial', 'u-marta', 'Marta Solberg', CURRENT_TIMESTAMP);

        INSERT INTO periods (id, household_id, period_key, status, opened_at, closed_at, closed_by_user_id, active_revision_number, version, created_at, updated_at) VALUES
          ('per-nov', 'hh-1', '2026-11', 'CLOSED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'u-andreas', 1, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('per-dec', 'hh-1', '2026-12', 'OPEN', CURRENT_TIMESTAMP, NULL, NULL, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO period_revisions (id, period_id, revision_number, snapshot_json, warnings_json, created_by_user_id, created_by_name, created_at)
        VALUES ('rev-nov', 'per-nov', 1, '{"totalExpensesMinor":"150000","closed":true}', '[]', 'u-andreas', 'Andreas RK', CURRENT_TIMESTAMP);

        INSERT INTO expenses (id, household_id, period_id, period_key, group_id, name, description, due_date, amount_state, expected_amount_minor, final_amount_minor, auto_mark_paid, requires_manual_confirm, is_cancelled, version, created_at, updated_at)
        VALUES ('exp-nov-1', 'hh-1', 'per-nov', '2026-11', 'grp-shared', 'Husleie Nov', '', '2026-11-15', 'CONFIRMED', 150000, 150000, 0, 0, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO expense_allocations (id, expense_id, participant_id, participant_name_snapshot, share_minor, share_percent_bps, is_frozen) VALUES
          ('ea-1', 'exp-nov-1', 'p-andreas', 'Andreas RK', 90000, 6000, 1),
          ('ea-2', 'exp-nov-1', 'p-marta', 'Marta Solberg', 60000, 4000, 1);
      `;
      execFileSync(
        prismaBinPath(),
        ["db", "execute", "--stdin", "--schema", join(prePrismaDir, "schema.prisma")],
        {
          cwd: API_ROOT,
          input: seedSql,
          env: { ...process.env, DATABASE_URL: dbUrl },
          stdio: ["pipe", "pipe", "pipe"],
          shell: process.platform === "win32",
        },
      );

      // 3. Apply the NEW migration (20261223070000_participant_names_role_pending_notifications)
      runPrisma(["migrate", "deploy"], dbUrl);

      // 4. Repeat migration deployment to verify idempotency
      runPrisma(["migrate", "deploy"], dbUrl);

      // 5. Boot real NestJS application on the upgraded DB
      ctx = await createTestAppOnExistingDb(tempDir, dbPath);

      // Verify participants, preserved display names, structured name backfill, and designated role backfill
      const participants = await ctx.prisma.participant.findMany({
        orderBy: { id: "asc" },
      });
      const byId = new Map(participants.map((p) => [p.id, p]));
      expect(byId.get("p-andreas")?.displayName).toBe("Andreas RK");
      expect(byId.get("p-andreas")?.firstName).toBe("Andreas");
      expect(byId.get("p-andreas")?.lastName).toBe("RK");
      expect(byId.get("p-andreas")?.designatedRoleKey).toBe("admin");

      expect(byId.get("p-marta")?.displayName).toBe("Marta Solberg");
      expect(byId.get("p-marta")?.firstName).toBe("Marta");
      expect(byId.get("p-marta")?.lastName).toBe("Solberg");
      expect(byId.get("p-marta")?.designatedRoleKey).toBe("member");

      expect(byId.get("p-nora")?.displayName).toBe("Nora");
      expect(byId.get("p-nora")?.firstName).toBe("Nora");
      expect(byId.get("p-nora")?.lastName).toBe("");
      expect(byId.get("p-nora")?.designatedRoleKey).toBe("participant");

      // Verify existing users can log in and roles/permissions are preserved with zero privilege escalation
      const adminLogin = await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "andreas", password: "AndreasLongPassphrase2026" })
        .expect(200);
      const adminToken = adminLogin.body.accessToken as string;

      const memberLogin = await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "marta", password: "MartaLongPassphrase2026" })
        .expect(200);
      const memberToken = memberLogin.body.accessToken as string;

      // Marta (member) still has ZERO admin privileges and cannot access Andreas's salary or admin backup endpoint
      await request(ctx.app.getHttpServer())
        .get("/api/v1/salaries/p-andreas")
        .set("Authorization", `Bearer ${memberToken}`)
        .expect(403);
      await request(ctx.app.getHttpServer())
        .get("/api/v1/backups")
        .set("Authorization", `Bearer ${memberToken}`)
        .expect(403);

      // Existing salary profiles & versions intact
      const adminSalary = await request(ctx.app.getHttpServer())
        .get("/api/v1/salaries/me?asOf=2026-12-15")
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(200);
      expect(adminSalary.body.effectiveVersion.grossAnnualMinor).toBe("75000000");

      // Historical closed period & snapshot intact
      const snap = await ctx.prisma.periodRevision.findUniqueOrThrow({
        where: { id: "rev-nov" },
      });
      expect(snap.snapshotJson).toBe('{"totalExpensesMinor":"150000","closed":true}');
      const novAlloc = await ctx.prisma.expenseAllocation.findMany({
        where: { expenseId: "exp-nov-1" },
        orderBy: { id: "asc" },
      });
      expect(novAlloc.map((a) => a.shareMinor.toString())).toEqual(["90000", "60000"]);

      // Backup & restore compatibility on the upgraded schema
      const backupRes = await request(ctx.app.getHttpServer())
        .post("/api/v1/backups")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ trigger: "MANUAL" })
        .expect(201);
      expect(backupRes.body.id).toBeTruthy();

      // Mutate a participant after backup, then restore backup and verify pre-mutation state returns
      await request(ctx.app.getHttpServer())
        .post("/api/v1/participants")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ firstName: "TempAfterBackup", designatedRoleKey: "participant" })
        .expect(201);
      expect(await ctx.prisma.participant.count()).toBe(4);

      await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/reauthenticate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ password: "AndreasLongPassphrase2026" })
        .expect(200);

      await request(ctx.app.getHttpServer())
        .post("/api/v1/backups/restore")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ backupId: backupRes.body.id, confirmRestore: true })
        .expect(200);

      expect(await ctx.prisma.participant.count()).toBe(3);
      const restoredNora = await ctx.prisma.participant.findUniqueOrThrow({
        where: { id: "p-nora" },
      });
      expect(restoredNora.firstName).toBe("Nora");
      expect(restoredNora.designatedRoleKey).toBe("participant");
    } finally {
      if (ctx) {
        await ctx.cleanup();
      } else {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }
  });

  it("initializes cleanly on a fresh database with all migrations applied", async () => {
    const ctx = await createTestApp();
    try {
      const headers = await issueTestSetupHeaders(ctx);
      const init = await request(ctx.app.getHttpServer())
        .post("/api/v1/setup/initialize")
        .set(headers)
        .send({
          householdName: "Fresh Install Household",
          adminFirstName: "Olav",
          adminLastName: "Berg",
          adminDisplayName: "Olav",
          adminUsername: "olav",
          adminPassword: "OlavLongPassphrase2026",
          initialPeriodKey: "2026-12",
        })
        .expect(201);

      const me = await request(ctx.app.getHttpServer())
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${init.body.accessToken}`)
        .expect(200);
      expect(me.body.firstName).toBe("Olav");
      expect(me.body.lastName).toBe("Berg");
      expect(me.body.displayName).toBe("Olav");

      const pendingCount = await ctx.prisma.pendingParticipantNotification.count();
      expect(pendingCount).toBe(0);
    } finally {
      await ctx.cleanup();
    }
  });
});
