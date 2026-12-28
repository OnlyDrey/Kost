/** What an upgrade does to temporary access from before the owner's approval (PD-IPA-17 to PD-IPA-21). Synthetic rows. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

const FOLDER = join(__dirname, "../prisma/migrations");
const NEW = "20261228170000_owner_approved_access";
const sql = (name: string) => readFileSync(join(FOLDER, name, "migration.sql"), "utf8");
const HOUR = 3600_000;

describe("upgrading temporary access", () => {
  let folder = ""; let db: DatabaseSync;
  const run = (statement: string, ...values: Array<string | number | null>) => db.prepare(statement).run(...values);
  /** Adds a row with the values that matter here, and something for every other required column. */
  const add = (table: string, row: Record<string, string | number | null>) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null }>;
    for (const column of columns) if (!(column.name in row) && column.notnull && column.dflt_value === null) row[column.name] = /INT|DATE|BOOL/.test(column.type) ? Date.now() : `${table}-${column.name}-${String(row["id"])}`;
    run(`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => "?").join()})`, ...Object.values(row));
  };
  const person = (id: string, withCreation = true) => {
    add("participants", { id, household_id: "h", display_name: `Fixture ${id}` });
    if (withCreation) add("audit_events", { id: `created-${id}`, household_id: "h", module: "participants", entity_type: "participant", entity_id: id, action: "CREATE" });
  };
  const invitation = (id: string, participant_id: string, accepted_at: number | null) => add("invitations", { id, household_id: "h", participant_id, role_id: "r", accepted_at });
  const start = () => {
    folder = mkdtempSync(join(tmpdir(), "kost-access-"));
    db = new DatabaseSync(join(folder, "before.sqlite"));
    db.exec("PRAGMA foreign_keys = ON");
    for (const name of readdirSync(FOLDER).filter((entry) => /^\d/.test(entry) && entry < NEW).sort()) db.exec(sql(name));
    add("households", { id: "h", name: "Upgrade fixture" });
    add("roles", { id: "r", household_id: "h", key: "fixture", name: "Fixture" });
    person("admin"); person("owner");
    for (const id of ["admin", "owner"]) add("users", { id: `u-${id}`, participant_id: id, username: `${id}_fixture`, is_active: 1 });
  };
  const upgrade = () => db.exec(sql(NEW));
  const neverHad = () => (db.prepare("SELECT id FROM participants WHERE never_had_account = 1 ORDER BY id").all() as Array<{ id: string }>).map((row) => row.id);
  afterEach(() => { db.close(); rmSync(folder, { recursive: true, force: true }); });

  it("applies the exception only to somebody known never to have had an account", () => {
    start();
    for (const id of ["child", "invited"]) person(id);
    invitation("i1", "invited", null);
    // Each of these leaves a doubt, or shows that there was an account.
    person("no-history", false);
    person("accepted"); invitation("i2", "accepted", Date.now());
    person("former"); add("audit_events", { id: "a1", household_id: "h", module: "users", entity_type: "user", entity_id: "gone", action: "CREATE", after_json: '{"participantId":"former"}' });
    person("traced"); add("security_events", { id: "s1", household_id: "h", event_type: "USER_CREATED", target_user_id: "gone", metadata_json: '{"participantId":"traced"}' });
    upgrade();
    expect(neverHad()).toEqual(["child", "invited"]);
  });

  it("applies it to nobody after a restore, whose earlier history may be missing", () => {
    start(); person("child");
    add("security_events", { id: "s1", household_id: "h", event_type: "BACKUP_RESTORED", metadata_json: "{}" });
    upgrade();
    expect(neverHad()).toEqual([]);
  });

  it("ends every open access, also an approved one, and keeps the history as it was", () => {
    start(); person("child");
    const now = Date.now();
    const access = (id: string, target: string, more: Record<string, string | number | null>) =>
      add("temporary_admin_access", { id, household_id: "h", admin_user_id: "u-admin", target_participant_id: target, reason: `Reason ${id}`, expires_at: now + HOUR, ...more });
    access("read", "owner", { access_level: "READ", write_approval_status: "NONE" });
    access("written", "owner", { access_level: "WRITE", write_approval_status: "APPROVED", write_approved_by_user_id: "u-owner", write_approved_at: now - HOUR });
    access("waiting", "owner", { access_level: "WRITE", write_approval_status: "PENDING" });
    access("accountless", "child", { access_level: "READ", write_approval_status: "NONE" });
    access("revoked", "owner", { access_level: "READ", revoked_at: now - 5, expires_at: now + HOUR });
    access("expired", "owner", { access_level: "READ", expires_at: now - HOUR });
    const others = ["users", "participants", "households"];
    const count = () => others.map((table) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
    const before = count();
    const kept = "SELECT id, reason, write_approval_status, write_approved_by_user_id, write_approved_at, expires_at, created_at FROM temporary_admin_access ORDER BY id";
    const history = db.prepare(kept).all();
    upgrade();

    const rows = db.prepare("SELECT id, ended_reason, revoked_at FROM temporary_admin_access ORDER BY id").all() as Array<{ id: string; ended_reason: string; revoked_at: number | null }>;
    expect(Object.fromEntries(rows.map((row) => [row.id, row.ended_reason]))).toEqual({
      accountless: "POLICY_CHANGED", expired: "EXPIRED", read: "POLICY_CHANGED", revoked: "REVOKED", waiting: "POLICY_CHANGED", written: "POLICY_CHANGED",
    });
    // Nothing says that somebody approved what they did not, and nothing that was recorded is gone.
    expect(db.prepare(kept).all()).toEqual(history);
    expect(rows.find((row) => row.id === "revoked")?.revoked_at).toBe(now - 5);
    expect(rows.find((row) => row.id === "expired")?.revoked_at).toBeNull();
    for (const id of ["read", "written", "waiting", "accountless"]) expect(Math.abs(rows.find((row) => row.id === id)!.revoked_at! - now)).toBeLessThan(60_000);
    const noted = db.prepare("SELECT entity_id, metadata_json FROM audit_events WHERE entity_type = 'temporary_admin_access' ORDER BY entity_id").all() as Array<{ entity_id: string; metadata_json: string }>;
    expect(noted.map((row) => row.entity_id)).toEqual(["accountless", "read", "waiting", "written"]);
    expect(JSON.parse(noted[1]!.metadata_json)).toEqual({ targetParticipantId: "owner", because: "POLICY_CHANGED" });
    expect(count()).toEqual(before);
    expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
