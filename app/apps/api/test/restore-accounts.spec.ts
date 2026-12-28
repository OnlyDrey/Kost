import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword, recoveryCodeHash, sha256Hex } from "../src/modules/auth/crypto.util";
import { configuredBackupKeys, encryptBackup } from "../src/modules/data/backup-crypto";
import { prepareRestoreCandidate } from "../src/modules/data/restore-candidate";
import { activateAccount, createTestApp, giveRecoveryCode, issueTestSetupHeaders, type TestContext } from "./test-app";

const ADMIN = "Synthetic-admin-password";
const MEMBER = "Synthetic-member-password";
const PLANTED = "Planted-by-administrator";

/** What a file says about accounts opens none, also when this server has sealed it (PD-IPA-15, B5). */
describe("accounts through a restore", () => {
  let ctx: TestContext; let adminId = ""; let token = ""; let memberId = ""; let serial = 0;
  const http = () => request(ctx.app.getHttpServer());
  const as = (value: string) => ({ Authorization: `Bearer ${value}` });
  const login = (identifier: string, password: string) => http().post("/api/v1/auth/login").send({ identifier, password });
  /** A consistent copy of the database, changed by whoever holds it. */
  const altered = async (change: (db: DatabaseSync) => void) => {
    const file = join(ctx.tempDir, `altered-${++serial}.sqlite`);
    await ctx.prisma.$executeRawUnsafe(`VACUUM INTO '${file.replace(/\\/g, "/")}'`);
    const db = new DatabaseSync(file);
    try { change(db); } finally { db.close(); }
    return file;
  };
  const upload = (file: string) => http().post("/api/v1/backups/restore/upload").set(as(token)).field("confirmRestore", "true").attach("backup", encryptBackup(readFileSync(file), configuredBackupKeys().active!), "backup.sqlite");
  const secrets = async (userId: string) => ({
    user: await ctx.prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, isActive: true, participantId: true } }),
    totp: await ctx.prisma.totpSecret.findUnique({ where: { userId }, select: { encryptedSecret: true, isEnabled: true } }),
    codes: (await ctx.prisma.recoveryCode.findMany({ where: { userId } })).map((code) => [code.codeHash, code.usedAt]),
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Restore Fixture", adminDisplayName: "Admin", adminUsername: "head_admin", adminPassword: ADMIN, initialPeriodKey: "2026-12" }).expect(201);
    token = init.body.accessToken; adminId = init.body.user.id;
    const made = await http().post("/api/v1/users").set(as(token)).send({ displayName: "Member", username: "a_member", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, made, MEMBER);
    memberId = made.body.id;
    await giveRecoveryCode(ctx, memberId);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("keeps everybody's password and factors, and starts no recovery that the file brings along", async () => {
    const before = await secrets(memberId);
    const hash = await hashPassword(PLANTED);
    const codeHash = await recoveryCodeHash(memberId, "AAAA-BBBB-CCCC-DDDD");
    const file = await altered((db) => {
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, memberId);
      db.prepare("UPDATE recovery_codes SET code_hash = ? WHERE user_id = ?").run(codeHash, memberId);
      db.prepare("INSERT INTO totp_secrets (id, user_id, encrypted_secret, is_enabled, updated_at) VALUES ('planted', ?, 'planted', 1, 0)").run(memberId);
      db.prepare("INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, purpose, from_server) VALUES ('planted', ?, ?, ?, 'ALL', 1)")
        .run(memberId, sha256Hex("planted-code"), Date.now() + 86_400_000);
      // The administrator's own session, now said to be the member's.
      db.prepare("UPDATE sessions SET user_id = ? WHERE user_id = ?").run(memberId, adminId);
      db.prepare("INSERT INTO categories (id, household_id, name, updated_at) SELECT 'planted', id, 'From the file', 0 FROM households").run();
    });
    await upload(file).expect(200);

    // The data came from the file, and the accounts did not.
    expect(await ctx.prisma.category.count({ where: { name: "From the file" } })).toBe(1);
    expect(await secrets(memberId)).toEqual(before);
    await login("a_member", PLANTED).expect(401);
    await login("a_member", MEMBER).expect(200);
    await http().post("/api/v1/auth/password-reset/confirm").send({ token: "planted-code", newPassword: PLANTED }).expect(400);
    expect((await http().get("/api/v1/auth/me").set(as(token)).expect(200)).body.id).toBe(adminId);
  });

  it("does not bring back a password, a used code or a closed account from an older backup", async () => {
    const older = await altered(() => undefined);
    const member = (await login("a_member", MEMBER).expect(200)).body.accessToken as string;
    const next = `${MEMBER}-2`;
    await http().post("/api/v1/auth/password").set(as(member)).send({ currentPassword: MEMBER, newPassword: next }).expect(200);
    await ctx.prisma.recoveryCode.updateMany({ where: { userId: memberId }, data: { usedAt: new Date() } });
    await http().patch(`/api/v1/users/${memberId}/status`).set(as(token)).send({ isActive: false }).expect(200);
    const before = await secrets(memberId);
    await upload(older).expect(200);
    expect(await secrets(memberId)).toEqual(before);
    await login("a_member", next).expect(401);
    await http().patch(`/api/v1/users/${memberId}/status`).set(as(token)).send({ isActive: true }).expect(200);
    await login("a_member", MEMBER).expect(401);
    await login("a_member", next).expect(200);
  });

  it("refuses a file that leaves an account out or gives it to somebody else, and never loses the administrator", async () => {
    const before = await secrets(memberId);
    const files: Array<[string, (db: DatabaseSync) => void]> = [
      ["RESTORE_ACCOUNTS_DIFFER", (db) => {
        db.exec("PRAGMA foreign_keys = OFF");
        for (const table of ["sessions", "recovery_codes", "password_reset_tokens", "user_roles", "user_preferences", "notifications"]) db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(memberId);
        db.prepare("DELETE FROM users WHERE id = ?").run(memberId);
      }],
      ["RESTORE_ACCOUNTS_DIFFER", (db) => {
        const [a, b] = db.prepare("SELECT id, participant_id FROM users").all() as Array<{ id: string; participant_id: string }>;
        db.exec("PRAGMA foreign_keys = OFF");
        db.prepare("UPDATE users SET participant_id = 'x' WHERE id = ?").run(a!.id);
        db.prepare("UPDATE users SET participant_id = ? WHERE id = ?").run(a!.participant_id, b!.id);
        db.prepare("UPDATE users SET participant_id = ? WHERE id = ?").run(b!.participant_id, a!.id);
      }],
    ];
    for (const [code, change] of files) {
      const refused = await upload(await altered(change));
      expect([refused.status, refused.body.code]).toEqual([409, code]);
    }
    expect(await secrets(memberId)).toEqual(before);
    await http().get("/api/v1/auth/me").set(as(token)).expect(200);
    // Who is an administrator is decided here, not by the file.
    const demoted = (db: DatabaseSync) => { db.prepare("DELETE FROM user_roles WHERE user_id = ?").run(adminId); };
    await upload(await altered(demoted)).expect(200);
    await http().get("/api/v1/users").set(as(token)).expect(200);
    // On a new installation the accounts come from the file, and one of them must be able to administer.
    const administrator = await ctx.prisma.user.findUniqueOrThrow({ where: { id: adminId }, include: { totpSecret: true, recoveryCodes: true } });
    await expect(prepareRestoreCandidate(await altered(demoted), { accounts: { users: [{ ...administrator, id: "new-admin", participantId: "new-person" }], restoredByUserId: "new-admin", session: null } }))
      .rejects.toMatchObject({ code: "RESTORE_WITHOUT_ADMIN" });
  });

  it("opens nobody's finances: access in the file has ended, and only somebody known here never to have had an account is one", async () => {
    const child = async (name: string) => (await http().post("/api/v1/participants").set(as(token)).send({ firstName: name }).expect(201)).body.id as string;
    const [still, since, doubtful] = [await child("Fixture still"), await child("Fixture since"), await child("Fixture doubtful")];
    const member = (await ctx.prisma.user.findUniqueOrThrow({ where: { id: memberId } })).participantId;
    const file = await altered((db) => {
      const add = db.prepare("INSERT INTO temporary_admin_access (id, household_id, admin_user_id, target_participant_id, access_level, reason, expires_at, write_approval_status, write_approved_by_user_id) SELECT ?, id, ?, ?, 'WRITE', 'Planted', ?, ?, ? FROM households");
      add.run("planted-approval", adminId, member, Date.now() + 3600_000, "APPROVED", memberId);
      add.run("planted-exception", adminId, still, Date.now() + 3600_000, "EXCEPTION", null);
      // The file claims it of everybody, and of somebody it does not know.
      db.prepare("UPDATE participants SET never_had_account = 1").run();
      db.prepare("INSERT INTO participants (id, household_id, display_name, never_had_account, updated_at) SELECT 'only-in-file', id, 'Fixture', 1, 0 FROM households").run();
    });
    await http().post(`/api/v1/participants/${since}/account`).set(as(token)).send({ username: "since_fixture", roleKeyOrId: "member" }).expect(201);
    await ctx.prisma.participant.update({ where: { id: doubtful }, data: { neverHadAccount: false } });
    await upload(file).expect(200);

    const rows = await ctx.prisma.temporaryAdminAccess.findMany({ where: { id: { startsWith: "planted" } } });
    expect(rows.map((row) => row.endedReason)).toEqual(["RESTORED", "RESTORED"]);
    for (const id of [member, still, since]) expect((await http().get(`/api/v1/salaries/${id}`).set(as(token))).status).toBe(403);
    expect((await ctx.prisma.participant.findMany({ where: { neverHadAccount: true } })).map((row) => row.id)).toEqual([still]);
    // Somebody whose account the older file does not have is not taken for somebody who never had one.
    const refused = await http().post("/api/v1/access/temporary-admin").set(as(token)).send({ targetParticipantId: since, reason: "Synthetic support", durationMinutes: 30 });
    expect([refused.status, refused.body.code]).toEqual([409, "ACCESS_OWNER_HISTORY_UNKNOWN"]);
  });

  it("takes the accounts from the file on a new installation, and from the server command", async () => {
    // Somebody else's accounts: here only the person who set the installation up has one.
    const file = await altered(() => undefined);
    const administrator = await ctx.prisma.user.findUniqueOrThrow({ where: { id: adminId }, include: { totpSecret: true, recoveryCodes: true } });
    await prepareRestoreCandidate(file, { accounts: { users: [{ ...administrator, id: "new-admin", participantId: "new-person" }], restoredByUserId: "new-admin", session: null } });
    const db = new DatabaseSync(file);
    try {
      expect((db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n).toBe(2);
      expect((db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL").get() as { n: number }).n).toBe(0);
      expect((db.prepare("SELECT password_hash FROM users WHERE id = ?").get(memberId) as { password_hash: string }).password_hash).toBe((await secrets(memberId)).user!.passwordHash);
    } finally { db.close(); }
    await prepareRestoreCandidate(await altered(() => undefined));
  });
});
