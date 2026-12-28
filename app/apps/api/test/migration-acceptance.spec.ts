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
      const adminHash = await hashPassword("AkselLongPassphrase2026");
      const memberHash = await hashPassword("MinaLongPassphrase2026");
      const seedSql = `
        INSERT INTO households (id, name, version, created_at, updated_at)
        VALUES ('hh-1', 'Nordås Husholdning', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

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
          ('p-aksel', 'hh-1', 'Aksel BN', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('p-mina', 'hh-1', 'Mina Solberg', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('p-nora', 'hh-1', 'Nora', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO users (id, participant_id, username, username_norm, email, email_norm, password_hash, password_meets_password_only_policy, is_active, failed_login_count, version, created_at, updated_at) VALUES
          ('u-aksel', 'p-aksel', 'aksel', 'aksel', 'aksel@example.test', 'aksel@example.test', '${adminHash}', 1, 1, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('u-mina', 'p-mina', 'mina', 'mina', 'mina@example.test', 'mina@example.test', '${memberHash}', 1, 1, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO user_preferences (id, user_id, language, locale, theme, accent_color, version, updated_at) VALUES
          ('up-aksel', 'u-aksel', 'nb', 'nb-NO', 'dark', '#356953', 1, CURRENT_TIMESTAMP),
          ('up-mina', 'u-mina', 'nb', 'nb-NO', 'light', '#356953', 1, CURRENT_TIMESTAMP);

        INSERT INTO user_roles (id, user_id, role_id, created_at) VALUES
          ('ur-1', 'u-aksel', 'role-admin', CURRENT_TIMESTAMP),
          ('ur-2', 'u-mina', 'role-member', CURRENT_TIMESTAMP);

        INSERT INTO financial_groups (id, household_id, name, description, type, version, created_at, updated_at)
        VALUES ('grp-shared', 'hh-1', 'Felles', '', 'SHARED', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO group_memberships (id, group_id, participant_id, role, status, display_name_snapshot, valid_from, created_at, updated_at) VALUES
          ('gm-1', 'grp-shared', 'p-aksel', 'MANAGER', 'ACTIVE', 'Aksel BN', '2026-11-01', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('gm-2', 'grp-shared', 'p-mina', 'MEMBER', 'ACTIVE', 'Mina Solberg', '2026-11-01', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO salary_profiles (id, household_id, participant_id, employer_name, job_title, version, created_at, updated_at) VALUES
          ('sp-aksel', 'hh-1', 'p-aksel', 'Nordic Tech', 'Engineer', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('sp-mina', 'hh-1', 'p-mina', 'Nordic Care', 'Advisor', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO salary_versions (id, salary_profile_id, valid_from, input_basis, input_amount_minor, gross_annual_minor, tax_percent_bps, reason, created_by_user_id, created_by_name, created_at) VALUES
          ('sv-aksel-1', 'sp-aksel', '2026-11-01', 'ANNUAL', 75000000, 75000000, 3000, 'Initial', 'u-aksel', 'Aksel BN', CURRENT_TIMESTAMP),
          ('sv-mina-1', 'sp-mina', '2026-11-01', 'ANNUAL', 50000000, 50000000, 2800, 'Initial', 'u-mina', 'Mina Solberg', CURRENT_TIMESTAMP);

        INSERT INTO periods (id, household_id, period_key, status, opened_at, closed_at, closed_by_user_id, active_revision_number, version, created_at, updated_at) VALUES
          ('per-nov', 'hh-1', '2026-11', 'CLOSED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'u-aksel', 1, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('per-dec', 'hh-1', '2026-12', 'OPEN', CURRENT_TIMESTAMP, NULL, NULL, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO period_revisions (id, period_id, revision_number, snapshot_json, warnings_json, created_by_user_id, created_by_name, created_at)
        VALUES ('rev-nov', 'per-nov', 1, '{"totalExpensesMinor":"150000","closed":true}', '[]', 'u-aksel', 'Aksel BN', CURRENT_TIMESTAMP);

        INSERT INTO expenses (id, household_id, period_id, period_key, group_id, name, description, due_date, amount_state, expected_amount_minor, final_amount_minor, auto_mark_paid, requires_manual_confirm, is_cancelled, version, created_at, updated_at)
        VALUES ('exp-nov-1', 'hh-1', 'per-nov', '2026-11', 'grp-shared', 'Husleie Nov', '', '2026-11-15', 'CONFIRMED', 150000, 150000, 0, 0, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

        INSERT INTO expense_allocations (id, expense_id, participant_id, participant_name_snapshot, share_minor, share_percent_bps, is_frozen) VALUES
          ('ea-1', 'exp-nov-1', 'p-aksel', 'Aksel BN', 90000, 6000, 1),
          ('ea-2', 'exp-nov-1', 'p-mina', 'Mina Solberg', 60000, 4000, 1);

        -- What the security migrations change: a shared-rule permission nobody gave, a lock in force and an open reset link.
        INSERT INTO roles (id, household_id, key, name, description, is_system, version, created_at, updated_at)
        VALUES ('role-own', 'hh-1', 'steward', 'Steward', 'Made by an administrator', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        INSERT INTO role_grants (id, role_id, module, action, scope_type, effect) VALUES
          ('rg-m5', 'role-member', 'allocation_rules', 'write', 'GROUP', 'ALLOW'),
          ('rg-o1', 'role-own', 'allocation_rules', 'write', 'GROUP', 'ALLOW');
        INSERT INTO participants (id, household_id, display_name, is_archived, version, created_at, updated_at)
        VALUES ('p-kari', 'hh-1', 'Kari', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        INSERT INTO users (id, participant_id, username, username_norm, password_hash, password_meets_password_only_policy, is_active, failed_login_count, locked_until, version, created_at, updated_at)
        VALUES ('u-kari', 'p-kari', 'kari', 'kari', '${memberHash}', 1, 1, 5, ${Date.now() + 600_000}, 1, ${Date.now()}, ${Date.now()});
        INSERT INTO user_roles (id, user_id, role_id, created_at) VALUES ('ur-3', 'u-kari', 'role-own', CURRENT_TIMESTAMP);
        INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
        VALUES ('open-link', 'u-mina', 'synthetic-hash', ${Date.now() + 3_600_000}, ${Date.now()});
        INSERT INTO coverage_attributions (id, household_id, group_id, period_id, period_key, covered_by_participant_id, covered_for_participant_id, amount_minor, created_by_user_id, created_at)
        VALUES ('cover-1', 'hh-1', 'grp-shared', 'per-dec', '2026-12', 'p-aksel', 'p-mina', 5000, 'u-aksel', ${Date.now()}),
          ('cover-2', 'hh-1', 'grp-shared', 'per-dec', '2026-12', 'p-aksel', 'p-mina', 7000, 'u-aksel', ${Date.now()}),
          ('cover-2:reversed', 'hh-1', 'grp-shared', 'per-dec', '2026-12', 'p-mina', 'p-aksel', 7000, 'u-aksel', ${Date.now()});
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
      expect(byId.get("p-aksel")?.displayName).toBe("Aksel BN");
      expect(byId.get("p-aksel")?.firstName).toBe("Aksel");
      expect(byId.get("p-aksel")?.lastName).toBe("BN");
      expect(byId.get("p-aksel")?.designatedRoleKey).toBe("admin");

      expect(byId.get("p-mina")?.displayName).toBe("Mina Solberg");
      expect(byId.get("p-mina")?.firstName).toBe("Mina");
      expect(byId.get("p-mina")?.lastName).toBe("Solberg");
      expect(byId.get("p-mina")?.designatedRoleKey).toBe("member");

      expect(byId.get("p-nora")?.displayName).toBe("Nora");
      expect(byId.get("p-nora")?.firstName).toBe("Nora");
      expect(byId.get("p-nora")?.lastName).toBe("");
      expect(byId.get("p-nora")?.designatedRoleKey).toBe("participant");

      // Verify existing users can log in and roles/permissions are preserved with zero privilege escalation
      const adminLogin = await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "aksel", password: "AkselLongPassphrase2026" })
        .expect(200);
      const adminToken = adminLogin.body.accessToken as string;

      const memberLogin = await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "mina", password: "MinaLongPassphrase2026" })
        .expect(200);
      const memberToken = memberLogin.body.accessToken as string;

      // Mina (member) still has ZERO admin privileges and cannot access Aksel's salary or admin backup endpoint
      await request(ctx.app.getHttpServer())
        .get("/api/v1/salaries/p-aksel")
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

      // Membership alone no longer lets anybody change shared rules; a role made for it still does.
      expect((await ctx.prisma.roleGrant.findMany({ where: { module: "allocation_rules" } })).map((grant) => grant.id)).toEqual(["rg-o1"]);
      // The lock in force moved along, and the link from before the new safeguards has ended.
      await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "kari", password: "MinaLongPassphrase2026" }).expect(401);
      expect((await ctx.prisma.authThrottle.findUniqueOrThrow({ where: { key: "account:u-kari" } })).blockedUntil!.getTime()).toBeGreaterThan(Date.now());
      expect(await ctx.prisma.passwordResetToken.findUniqueOrThrow({ where: { id: "open-link" } })).toMatchObject({ purpose: "PASSWORD", outcome: "SUPERSEDED", usedAt: expect.any(Date) });
      // Covers from before, and one that one person took back, stand as they were recorded. Nobody is asked to confirm them.
      expect(await ctx.prisma.coverageAttribution.findMany({ select: { id: true, amountMinor: true }, orderBy: { id: "asc" } })).toEqual([
        { id: "cover-1", amountMinor: 5000n }, { id: "cover-2", amountMinor: 7000n }, { id: "cover-2:reversed", amountMinor: 7000n },
      ]);
      expect(await ctx.prisma.coverProposal.count()).toBe(0);
      // Nothing is claimed about how earlier bills were shared.
      expect(await ctx.prisma.expense.findUniqueOrThrow({ where: { id: "exp-nov-1" } })).toMatchObject({ originalPeriodKey: null, allocationBasis: null });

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
      expect(await ctx.prisma.participant.count()).toBe(5);

      await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/reauthenticate")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ password: "AkselLongPassphrase2026" })
        .expect(200);

      await request(ctx.app.getHttpServer())
        .post("/api/v1/backups/restore")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ backupId: backupRes.body.id, confirmRestore: true })
        .expect(200);

      expect(await ctx.prisma.participant.count()).toBe(4);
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
