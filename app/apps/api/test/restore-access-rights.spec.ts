import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encryptBufferWithPassword, hashPassword, sha256Hex } from "../src/modules/auth/crypto.util";
import { bundleHeader, filePart, signManifest } from "../src/modules/data/backup-bundle";
import { configuredBackupKeys, encryptBackup } from "../src/modules/data/backup-crypto";
import { prepareRestoreCandidate } from "../src/modules/data/restore-candidate";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-restore-password";
const CHOSEN = "Chosen-by-the-administrator";
const DAY = 24 * 60 * 60 * 1000;

/** A restore brings back the household's data, and nobody's earlier access to it (B5). */
describe("access rights through a restore", () => {
  let ctx: TestContext; let shared = ""; let ownerGroup = ""; let serial = 0;
  const token: Record<string, string> = {}; const user: Record<string, string> = {}; const person: Record<string, string> = {};
  const http = () => request(ctx.app.getHttpServer());
  const call = (who: string, method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) => {
    const sent = http()[method](`/api/v1${path}`).set({ Authorization: `Bearer ${token[who]}` });
    return body ? sent.send(body) : sent;
  };
  const login = async (who: string) => { token[who] = (await http().post("/api/v1/auth/login").send({ identifier: who, password: PASSWORD }).expect(200)).body.accessToken; };
  const add = async (who: string, roleKeyOrId = "member", activate = true) => {
    const made = await call("admin", "post", "/users", { displayName: `Fixture ${who}`, username: who, roleKeyOrId }).expect(201);
    user[who] = made.body.id; person[who] = made.body.participantId;
    if (!activate) return made.body.activationToken as string;
    await activateAccount(ctx, made, PASSWORD);
    await login(who);
    return "";
  };
  const backup = async () => (await call("admin", "post", "/backups", {}).expect(201)).body.id as string;
  const back = async (backupId: string) => {
    await call("admin", "post", "/backups/restore", { backupId, confirmRestore: true }).expect(200);
    // Everybody but the administrator signs in again.
    for (const who of ["owner", "reader", "second"]) if (user[who]) await http().post("/api/v1/auth/login").send({ identifier: who, password: PASSWORD }).then((answer) => { if (answer.status === 200) token[who] = answer.body.accessToken; });
  };
  const upload = (content: Buffer, fields: Record<string, string> = {}) => {
    const sent = http().post("/api/v1/backups/restore/upload").set({ Authorization: `Bearer ${token["admin"]}` }).field("confirmRestore", "true");
    for (const [name, value] of Object.entries(fields)) sent.field(name, value);
    return sent.attach("backup", content, "backup.kostset");
  };
  /** A consistent readable copy of the database, changed or not. */
  const copy = async (change?: (db: DatabaseSync) => void) => {
    const file = join(ctx.tempDir, `copy-${++serial}.sqlite`);
    await ctx.prisma.$executeRawUnsafe(`VACUUM INTO '${file.replace(/\\/g, "/")}'`);
    if (change) { const db = new DatabaseSync(file); try { change(db); } finally { db.close(); } }
    return file;
  };
  /** As this installation itself would have sealed it: genuine, but not necessarily true any longer. */
  const genuine = async (change?: (db: DatabaseSync) => void) => encryptBackup(readFileSync(await copy(change)), configuredBackupKeys().active!);
  const seesGroup = async (who = "reader") => (await call(who, "get", `/groups/${ownerGroup}`)).status === 200;
  const seesSalary = async (who = "reader") => (await call(who, "get", `/salaries/${person["owner"]}`)).status === 200;
  const share = (resourceType: string, resourceId?: string) => call("owner", "post", "/access/private-shares", { targetUserId: user["reader"], resourceType, ...(resourceId ? { resourceId } : {}) }).expect(201);
  /** Everything about money, as it is stored. */
  const money = async () => createHash("sha256").update(JSON.stringify(await Promise.all([
    ctx.prisma.expense.findMany({ orderBy: { id: "asc" }, include: { allocations: { orderBy: { id: "asc" } }, payments: true } }),
    ctx.prisma.privateLoan.findMany({ orderBy: { id: "asc" } }), ctx.prisma.period.findMany({ orderBy: { id: "asc" } }), ctx.prisma.periodRevision.findMany({ orderBy: { id: "asc" } }),
  ]), (_key, value: unknown) => (typeof value === "bigint" ? String(value) : value))).digest("hex");

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Rights Fixture", adminDisplayName: "Fixture admin", adminUsername: "admin", adminPassword: PASSWORD, initialPeriodKey: "2026-12" }).expect(201);
    token["admin"] = init.body.accessToken; user["admin"] = init.body.user.id;
    for (const who of ["owner", "reader"]) await add(who);
    ownerGroup = (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: person["owner"]! } })).id;
    shared = (await call("admin", "post", "/groups", { name: "Fixture shared", type: "SHARED", memberParticipantIds: [person["owner"], person["reader"]] }).expect(201)).body.id;
    const rule = (await call("admin", "post", "/allocation-rules", { name: "Fixture split", method: "EQUAL", groupId: shared }).expect(201)).body.id as string;
    await call("admin", "post", "/expenses", { name: "Fixture bill", groupId: shared, allocationRuleId: rule, dueDate: "2026-12-10", finalAmountMinor: "3000" }).expect(201);
    await call("owner", "post", "/private-loans", { name: "Fixture debt", direction: "LENT", counterpartyName: "Fixture", initialPrincipalMinor: "1000", loanDate: "2026-12-01" }).expect(201);
  }, 60_000);
  beforeEach(async () => { clearRequestLimit(ctx); await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } }); });
  afterAll(async () => { await ctx?.cleanup(); });

  it("restores only what this installation's own keys prove, and refuses anything an administrator could have made", async () => {
    const plain = await copy();
    const planted = await copy((db) => {
      db.prepare("INSERT INTO access_grants (id, household_id, user_id, object_type, object_id, module, action, effect, granted_by_user_id) SELECT 'planted', id, ?, 'PARTICIPANT_SALARY', ?, 'salaries', 'read', 'ALLOW', ? FROM households")
        .run(user["admin"]!, person["owner"]!, user["owner"]!);
    });
    const content = readFileSync(planted);
    const parts = { database: filePart(planted), files: [] };
    const other = Buffer.from("3f".repeat(32), "hex");
    const cases: Array<[string, Buffer, string]> = [
      ["readable, unchanged", readFileSync(plain), "BACKUP_NOT_FROM_SERVER"],
      ["readable, changed", content, "BACKUP_NOT_FROM_SERVER"],
      ["sealed with a password of one's own", encryptBufferWithPassword(content, CHOSEN), "BACKUP_NOT_FROM_SERVER"],
      ["a set signed with a password of one's own", Buffer.concat([bundleHeader(signManifest(parts, CHOSEN)), content]), "BACKUP_NOT_FROM_SERVER"],
      ["sealed with a key of one's own", encryptBackup(content, other), "BACKUP_KEY_UNKNOWN"],
      ["an unsigned set", (() => {
        const list = Buffer.from(JSON.stringify(parts)); const length = Buffer.alloc(4); length.writeUInt32BE(list.length);
        return Buffer.concat([Buffer.from("KOSTSET1"), length, list, content]);
      })(), "BACKUP_UNAUTHENTICATED"],
    ];
    const before = await money();
    const safety = await ctx.prisma.backupRecord.count();
    for (const [name, file, code] of cases) {
      const uploaded = await upload(file);
      expect([name, uploaded.status, uploaded.body.code]).toEqual([name, 400, code]);
      await upload(file, { password: CHOSEN }).expect(400);
      if (file.length < 1_400_000) {
        const inline = await call("admin", "post", "/backups/restore", { archiveBase64: file.toString("base64"), password: CHOSEN, confirmRestore: true });
        expect([name, inline.status, inline.body.code]).toEqual([name, 400, code]);
      }
    }
    // Nothing was written or left behind, and the attempts are in the security history.
    expect(await money()).toBe(before);
    expect(await ctx.prisma.accessGrant.count({ where: { id: "planted" } })).toBe(0);
    expect(await ctx.prisma.backupRecord.count()).toBe(safety);
    expect(readdirSync(ctx.tempDir).filter((name) => name.startsWith(".kost-"))).toEqual([]);
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "BACKUP_RESTORE_DENIED" } })).toBeGreaterThanOrEqual(4);
  });

  it("still restores its own files: sealed, and readable sets it signed itself in earlier versions", async () => {
    const before = await money();
    const plain = await copy();
    const earlier = Buffer.concat([bundleHeader(signManifest({ database: filePart(plain), files: [] })), readFileSync(plain)]);
    for (const file of [await genuine(), earlier]) {
      const extra = await call("admin", "post", "/registers/categories", { name: "Added afterwards" }).expect(201);
      expect((await upload(file).expect(200)).body).toMatchObject({ restored: true, integrity: "ok" });
      expect(await ctx.prisma.category.count({ where: { id: extra.body.id } })).toBe(0);
      expect(await money()).toBe(before);
    }
    for (const who of ["owner", "reader"]) await login(who);
  });

  it("does not bring back shares, grants, roles or memberships that ended, and keeps those given since", async () => {
    await add("second", "admin");
    await share("PRIVATE_GROUP", ownerGroup);
    const grant = (await call("admin", "post", "/access/grants", { userId: user["reader"], module: "periods", action: "write", effect: "ALLOW" }).expect(201)).body.id as string;
    const older = await backup();
    const before = await money();

    const given = await ctx.prisma.accessGrant.findFirstOrThrow({ where: { objectType: "PRIVATE_GROUP", revokedAt: null } });
    await call("owner", "delete", `/access/private-shares/${given.id}`).expect(200);
    await call("admin", "delete", `/access/grants/${grant}`).expect(200);
    await share("SALARY");
    const denied = (await call("admin", "post", "/access/grants", { userId: user["reader"], module: "loans", action: "read", effect: "DENY" }).expect(201)).body.id as string;
    await call("admin", "put", `/users/${user["second"]}/roles`, { roleIdsOrKeys: ["member"] }).expect((answer) => expect(answer.status).toBeLessThan(300));
    await call("admin", "post", `/groups/${shared}/members`, { participantId: person["reader"], status: "INACTIVE" }).expect((answer) => expect(answer.status).toBeLessThan(300));
    expect([await seesGroup(), await seesSalary()]).toEqual([false, true]);

    await back(older);
    expect([await seesGroup(), await seesSalary()]).toEqual([false, true]);
    const now = Object.fromEntries((await ctx.prisma.accessGrant.findMany()).map((row) => [row.id, row.revokedAt === null]));
    expect([now[given.id], now[grant], now[denied]]).toEqual([false, false, true]);
    await call("reader", "get", "/loans").expect(403);
    await call("second", "get", "/users").expect(403);
    expect((await ctx.prisma.participant.findUniqueOrThrow({ where: { id: person["second"]! } })).designatedRoleKey).toBe("member");
    await call("reader", "get", `/groups/${shared}`).expect(403);
    expect(await money()).toBe(before);

    await call("admin", "delete", `/access/grants/${denied}`).expect(200);
    await call("admin", "post", `/groups/${shared}/members`, { participantId: person["reader"], status: "ACTIVE" });
  });

  it("does not revive the shares of an account that has been closed since", async () => {
    await share("PRIVATE_GROUP", ownerGroup);
    const older = await backup();
    await call("admin", "patch", `/users/${user["owner"]}/status`, { isActive: false }).expect(200);
    await back(older);
    expect([await seesGroup(), await seesSalary()]).toEqual([false, false]);
    await call("admin", "patch", `/users/${user["owner"]}/status`, { isActive: true }).expect(200);
    expect([await seesGroup(), await seesSalary()]).toEqual([false, false]);
    await login("owner");
  });

  it("ends requests, approvals, activation links and invitations of the time of the backup", async () => {
    const first = await add("newcomer", "member", false);
    const invited = (await call("admin", "post", "/invitations", { displayName: "Fixture guest", roleKeyOrId: "admin" }).expect(201)).body as { invitation: { id: string }; token: string };
    await call("reader", "post", "/access/requests", { module: "periods", action: "write", reason: "Synthetic need" }).expect(201);
    const asked = (await call("admin", "post", "/access/temporary-admin", { targetParticipantId: person["owner"], reason: "Synthetic support", scopeModules: ["salaries"], durationMinutes: 30 }).expect(201)).body.id as string;
    const older = await backup();
    // Since then the link has been replaced, and the request approved and ended.
    await call("admin", "post", `/users/${user["newcomer"]}/activation/reissue`, {}).expect(200);
    await call("owner", "post", `/access/temporary-admin/${asked}/review`, { decision: "APPROVED" }).expect(200);
    await call("owner", "delete", `/access/temporary-admin/${asked}`).expect(200);

    await back(older);
    expect(await ctx.prisma.accessRequest.count({ where: { status: "PENDING" } })).toBe(0);
    await http().post("/api/v1/auth/activate-account").send({ token: first, newPassword: PASSWORD }).expect(400);
    await http().post("/api/v1/invitations/accept").send({ token: invited.token, username: "guest_fixture", password: PASSWORD }).expect(400);
    await call("owner", "post", `/access/temporary-admin/${asked}/review`, { decision: "APPROVED" }).expect(409);
    expect(await seesSalary("admin")).toBe(false);
    // What happened in between is known: approved and ended, not merely asked for.
    expect(await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id: asked } })).toMatchObject({ approvalStatus: "APPROVED", endedReason: "REVOKED" });
    // A new link works.
    const link = await call("admin", "post", `/users/${user["newcomer"]}/activation/reissue`, {}).expect(200);
    await activateAccount(ctx, link, PASSWORD);
  });

  it("does not wipe the history of who has had access", async () => {
    const older = await backup();
    await share("SALARY");
    await call("reader", "get", "/users").expect(403);
    const access = { module: "access", entityType: "private_share" };
    const [events, denials] = [await ctx.prisma.auditEvent.count({ where: access }), await ctx.prisma.securityEvent.count({ where: { eventType: "PRIVATE_RESOURCE_SHARED" } })];
    await back(older);
    expect(await ctx.prisma.auditEvent.count({ where: access })).toBe(events);
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "PRIVATE_RESOURCE_SHARED" } })).toBe(denials);
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "BACKUP_RESTORED" } })).toBeGreaterThanOrEqual(1);
  });

  it("trusts nothing about access that only the file says, even in a file of its own", async () => {
    const hash = await hashPassword(CHOSEN);
    const file = await genuine((db) => {
      const household = (db.prepare("SELECT id FROM households").get() as { id: string }).id;
      const grant = db.prepare("INSERT INTO access_grants (id, household_id, user_id, group_id, object_type, object_id, module, action, effect, granted_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ALLOW', ?)");
      grant.run("file-share", household, user["reader"]!, ownerGroup, "PRIVATE_GROUP", ownerGroup, "*", "read", user["owner"]!);
      grant.run("file-salary", household, user["admin"]!, null, "PARTICIPANT_SALARY", person["owner"]!, "salaries", "read", user["owner"]!);
      grant.run("file-grant", household, user["reader"]!, null, null, null, "periods", "write", user["admin"]!);
      db.prepare("INSERT INTO participants (id, household_id, display_name, updated_at) VALUES ('file-person', ?, 'Fixture stranger', 0)").run(household);
      db.prepare("INSERT INTO users (id, participant_id, username, username_norm, password_hash, updated_at) VALUES ('file-user', 'file-person', 'stranger', 'stranger', ?, 0)").run(hash);
      db.prepare("INSERT INTO user_roles (id, user_id, role_id) SELECT 'file-role', 'file-user', id FROM roles WHERE key = 'admin'").run();
      db.prepare("INSERT INTO user_roles (id, user_id, role_id) SELECT 'file-role-2', ?, id FROM roles WHERE key = 'admin'").run(user["reader"]!);
      db.prepare("INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, purpose, from_server) VALUES ('file-link', ?, ?, ?, 'ACTIVATION', 0)").run(user["owner"]!, sha256Hex("file-link"), Date.now() + DAY);
    });
    await upload(file).expect(200);
    for (const who of ["owner", "reader"]) await login(who);
    expect((await ctx.prisma.accessGrant.findMany({ where: { id: { startsWith: "file-" }, revokedAt: null } })).length).toBe(0);
    expect([await seesGroup(), await seesSalary("admin")]).toEqual([false, false]);
    await call("reader", "get", "/users").expect(403);
    // An account this installation does not know is closed until an administrator opens it.
    await http().post("/api/v1/auth/login").send({ identifier: "stranger", password: CHOSEN }).expect(401);
    await http().post("/api/v1/auth/activate-account").send({ token: "file-link", newPassword: CHOSEN }).expect(400);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: "file-user" } })).isActive).toBe(false);
  });

  it("changes nothing when it fails before the database is replaced", async () => {
    const file = await copy();
    const state = async () => [await money(), await ctx.prisma.accessGrant.findMany({ orderBy: { id: "asc" } }), await ctx.prisma.userRole.findMany({ orderBy: { id: "asc" } }), await ctx.prisma.session.count({ where: { revokedAt: null } })];
    const before = await state();
    await expect(prepareRestoreCandidate(file, { installed: ctx.dbPath, record: () => Promise.reject(new Error("synthetic failure")) })).rejects.toThrow("synthetic failure");
    // The staged copy itself was rolled back whole, too.
    const db = new DatabaseSync(file, { readOnly: true });
    try { expect((db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL").get() as { n: number }).n).toBeGreaterThan(0); } finally { db.close(); }
    expect(await state()).toEqual(before);
  });

  it("follows the same rule for private shares from the server command, which otherwise takes the accounts of the file", async () => {
    await share("PRIVATE_GROUP", ownerGroup);
    const [kept, ended] = [await share("SALARY"), await share("PRIVATE_AUDIT")].map((answer) => (answer.body as { id: string }).id);
    const [known, unknown] = [await copy(), await copy()];
    await call("owner", "delete", `/access/private-shares/${ended}`).expect(200);
    const open = (file: string) => {
      const db = new DatabaseSync(file, { readOnly: true });
      try { return db.prepare("SELECT id FROM access_grants WHERE object_type IS NOT NULL AND revoked_at IS NULL").all().map((row) => String(row["id"])); } finally { db.close(); }
    };
    await prepareRestoreCandidate(known, { installed: ctx.dbPath });
    expect(open(known)).toContain(kept);
    expect(open(known)).not.toContain(ended);
    // Without the installation it came from, nobody can tell which still hold.
    await prepareRestoreCandidate(unknown);
    expect(open(unknown)).toEqual([]);
  });
});
