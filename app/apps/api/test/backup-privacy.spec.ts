import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptBufferWithPassword } from "../src/modules/auth/crypto.util";
import { bundleHeader, filePart, parseManifest, signManifest } from "../src/modules/data/backup-bundle";
import { configuredBackupKeys, encryptBackup } from "../src/modules/data/backup-crypto";
import { uploadManifestFor, uploadsDirFor } from "../src/modules/data/backup-files";
import { pruneScheduledBackups, writeScheduledBackup } from "../src/modules/data/scheduled-backup";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const KEY = "7c".repeat(32);
const OTHER = "3f".repeat(32);
const ADMIN = "Synthetic-admin-password";
const MEMBER = "Synthetic-member-password";
const CHOSEN = "Chosen-by-the-administrator";
/** Stands for one person's private finances: it must not be readable in anything an administrator can fetch. */
const SECRET = "Fixture private purpose";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** An administrator cannot get at somebody's private finances through a backup (B1-B3). */
describe("backups and private finances", () => {
  let ctx: TestContext; let token = ""; let member = ""; let householdId = "";
  const http = () => request(ctx.app.getHttpServer());
  const as = (value = token) => ({ Authorization: `Bearer ${value}` });
  const backups = () => join(ctx.tempDir, "backups");
  const keys = (active: string, previous = "") => {
    process.env["BACKUP_ENCRYPTION_KEY"] = active;
    process.env["BACKUP_ENCRYPTION_PREVIOUS_KEYS"] = previous;
  };
  const encrypt = (enabled: boolean) => http().put("/api/v1/backups/encryption").set(as()).send({ enabled, ...(enabled ? {} : { acknowledgeUnencrypted: true }) });
  const make = async () => (await http().post("/api/v1/backups").set(as()).send({}).expect(201)).body.id as string;
  const record = (id: string) => ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id } });
  const get = (id: string) => http().get(`/api/v1/backups/${id}/download`).set(as()).buffer(true).parse((res, done) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.on("end", () => done(null, Buffer.concat(chunks)));
  });
  const body = (response: { body: unknown }) => response.body as Buffer;
  /** Refused, with nothing but the reason. */
  const refused = async (id: string, status: number, code: string) => {
    const response = await get(id);
    const text = body(response).toString("latin1");
    expect([response.status, (JSON.parse(text) as { code: string }).code]).toEqual([status, code]);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("backups");
    expect(response.headers["x-backup-sha256"]).toBeUndefined();
  };
  /** A file of any kind, recorded as a backup the way the database would say it. */
  const plant = async (content: Buffer, over: { fileName?: string; isEncrypted?: boolean } = {}) => {
    const fileName = over.fileName ?? `planted-${Math.random().toString(36).slice(2)}.sqlite.kostenc`;
    const filePath = join(backups(), fileName);
    mkdirSync(backups(), { recursive: true });
    writeFileSync(filePath, content);
    return (await ctx.prisma.backupRecord.create({ data: {
      householdId, fileName, filePath, sizeBytes: BigInt(content.length), isEncrypted: over.isEncrypted ?? true, schemaVersion: "3.0.0",
      checksumSha256: createHash("sha256").update(content).digest("hex"),
    } })).id;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Backup Fixture", adminDisplayName: "Admin", adminUsername: "head_admin", adminPassword: ADMIN, initialPeriodKey: "2026-12" }).expect(201);
    token = init.body.accessToken;
    householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
    const made = await http().post("/api/v1/users").set(as()).send({ displayName: "Member", username: "a_member", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, made, MEMBER);
    member = (await http().post("/api/v1/auth/login").send({ identifier: "a_member", password: MEMBER }).expect(200)).body.accessToken;
    await http().post("/api/v1/private-loans").set(as(member))
      .send({ name: "Fixture debt", direction: "LENT", counterpartyName: "Fixture person", purpose: SECRET, initialPrincipalMinor: "123400", loanDate: "2026-12-01" }).expect(201);
    await http().put("/api/v1/me/avatar").set(as(member)).send({ imageBase64: PNG }).expect(200);
  }, 60_000);
  beforeEach(async () => {
    clearRequestLimit(ctx);
    keys(KEY);
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
  });
  afterAll(async () => { keys(KEY); await ctx?.cleanup(); });

  it("does not let an administrator read a member's private finances by choosing a password or turning encryption off", async () => {
    // The way that was open: a password of one's own, or no encryption at all.
    const own = await http().post("/api/v1/backups").set(as()).send({ password: CHOSEN });
    expect(own.status).toBe(400);
    await encrypt(false).expect(200);
    const plain = await make();
    // Written, for the server operator, and readable there.
    expect(readFileSync((await record(plain)).filePath).includes(SECRET)).toBe(true);
    await refused(plain, 409, "BACKUP_SERVER_ONLY");
    // Turning encryption on again changes no file and opens none.
    await encrypt(true).expect(200);
    await refused(plain, 409, "BACKUP_SERVER_ONLY");
    expect(readFileSync((await record(plain)).filePath).includes(SECRET)).toBe(true);
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "BACKUP_DOWNLOAD_DENIED" } })).toBe(2);
  });

  it("still downloads a manual and a scheduled backup that the server's key has sealed, images included", async () => {
    const scheduled = await writeScheduledBackup(ctx.prisma, householdId);
    for (const id of [await make(), scheduled.id]) {
      const response = await get(id).expect(200);
      expect(response.headers["content-disposition"]).toContain(".kostset");
      const whole = body(response);
      expect(whole.includes(SECRET)).toBe(false);
      expect(whole.includes(Buffer.from(PNG, "base64"))).toBe(false);
      expect(whole.includes(KEY)).toBe(false);
      // What is not sealed says sizes, checksums and the server's own names only.
      const manifest = parseManifest(whole.subarray(12, 12 + whole.readUInt32BE(8)).toString("utf8"));
      expect(Object.keys(manifest).sort()).toEqual(["database", "files", "key", "version"]);
      expect(manifest.files.every((file) => /^avatars\/[\w-]+\.png\.kostenc$/.test(file.path))).toBe(true);
    }
    // An earlier key that the server still holds counts; one it no longer holds does not.
    const older = await make();
    keys(OTHER, KEY);
    await get(older).expect(200);
    keys(OTHER);
    await refused(older, 400, "BACKUP_KEY_UNKNOWN");
    keys("");
    await refused(older, 400, "BACKUP_KEY_UNKNOWN");
    keys("not-a-key");
    await refused(older, 409, "BACKUP_ENCRYPTION_KEY_MISSING");
  });

  it("judges the bytes, not the name, the extension or what the record says", async () => {
    const database = Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.from(SECRET), Buffer.alloc(500)]);
    const active = configuredBackupKeys().active!;
    const sealed = encryptBackup(database, active);
    const changed = Buffer.from(sealed); changed[changed.length - 1]! ^= 1;
    const relabelled = Buffer.concat([sealed.subarray(0, 8), sealed.subarray(8, 16), database]);
    const cases: Array<[string, Buffer, number, string]> = [
      ["plaintext named as encrypted", database, 409, "BACKUP_SERVER_ONLY"],
      ["sealed with a password", encryptBufferWithPassword(database, CHOSEN), 409, "BACKUP_SERVER_ONLY"],
      ["the mark of an encrypted file in front of plaintext", Buffer.concat([Buffer.from("KOSTENC2"), database]), 400, "BACKUP_KEY_UNKNOWN"],
      ["mark and key id in front of plaintext", relabelled, 400, "BACKUP_ARCHIVE_DAMAGED"],
      ["sealed with a key of somebody's own", encryptBackup(database, Buffer.from(OTHER, "hex")), 400, "BACKUP_KEY_UNKNOWN"],
      ["changed", changed, 400, "BACKUP_ARCHIVE_DAMAGED"],
      ["cut short", sealed.subarray(0, 30), 400, "BACKUP_ARCHIVE_DAMAGED"],
      ["sealed, but not a database", encryptBackup(Buffer.from("something else"), active), 409, "BACKUP_SERVER_ONLY"],
      ["sealed around a readable-to-the-administrator file", encryptBackup(encryptBufferWithPassword(database, CHOSEN), active), 409, "BACKUP_SERVER_ONLY"],
      ["empty", Buffer.alloc(0), 409, "BACKUP_SERVER_ONLY"],
    ];
    for (const [, content, status, code] of cases) await refused(await plant(content), status, code);
    // The other way round: properly sealed, whatever it is called.
    const response = await get(await plant(sealed, { fileName: "looks-plain.sqlite", isEncrypted: false })).expect(200);
    expect(body(response).equals(sealed)).toBe(true);
  });

  it("refuses a sealed database when anything saved with it is not sealed the same way", async () => {
    const database = encryptBackup(Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(100)]), configuredBackupKeys().active!);
    const image = Buffer.from(PNG, "base64");
    const withFile = async (name: string, content: Buffer, manifest: "none" | "server" | "password") => {
      const id = await plant(database);
      const set = uploadsDirFor((await record(id)).filePath);
      mkdirSync(join(set, "avatars"), { recursive: true });
      writeFileSync(join(set, "avatars", name), content);
      const parts = { database: filePart((await record(id)).filePath), files: [{ path: `avatars/${name}`, ...filePart(join(set, "avatars", name)) }] };
      if (manifest !== "none") writeFileSync(uploadManifestFor(set), JSON.stringify(signManifest(parts, manifest === "password" ? CHOSEN : undefined)));
      return id;
    };
    const active = configuredBackupKeys().active!;
    for (const manifest of ["none", "server"] as const) {
      await refused(await withFile("one.png", image, manifest), 409, "BACKUP_SERVER_ONLY");
      await refused(await withFile("one.png.kostenc", image, manifest), 409, "BACKUP_SERVER_ONLY");
      await refused(await withFile("one.png.kostenc", encryptBufferWithPassword(image, CHOSEN), manifest), 409, "BACKUP_SERVER_ONLY");
      await refused(await withFile("one.png.kostenc", encryptBackup(image, Buffer.from(OTHER, "hex")), manifest), 400, "BACKUP_KEY_UNKNOWN");
      expect(body(await get(await withFile("one.png.kostenc", encryptBackup(image, active), manifest)).expect(200)).includes(image)).toBe(false);
    }
    await refused(await withFile("one.png.kostenc", encryptBackup(image, active), "password"), 409, "BACKUP_SERVER_ONLY");
  });

  it("offers no other way to the files, and says which ones can be downloaded", async () => {
    await encrypt(false).expect(200);
    const plain = await make();
    await encrypt(true).expect(200);
    const sealed = await make();
    const missing = await make();
    rmSync((await record(missing)).filePath);
    const listed = (await http().get("/api/v1/backups").set(as()).expect(200)).body.items as Array<{ id: string; availability: string }>;
    const said = (id: string) => listed.find((item) => item.id === id)?.availability;
    expect([said(plain), said(sealed), said(missing)]).toEqual(["SERVER_ONLY", "DOWNLOAD", "MISSING"]);
    // Where the files are on the server is nobody's business but the operator's.
    const status = (await http().get("/api/v1/system/status").set(as()).expect(200)).body;
    for (const answer of [listed, status]) expect(JSON.stringify(answer)).not.toContain("filePath");
    expect(JSON.stringify(status)).not.toContain(KEY);

    const { fileName } = await record(plain);
    for (const path of [`/backups/${fileName}`, `/data/backups/${fileName}`, `/api/v1/backups/${fileName}`, `/api/v1/backups/${plain}`, `/api/v1/backups/${plain}/uploads`,
      `/api/v1/backups/${fileName}/download`, `/api/v1/backups/..%2F..%2Fbackups%2F${fileName}/download`, `/api/v1/backups/${plain}/download?plaintext=true&password=${CHOSEN}`]) {
      const response = await http().get(path).set(as());
      expect([path, response.status >= 400]).toEqual([path, true]);
      expect(response.text ?? "").not.toContain(SECRET);
    }
    // Only an administrator, and only just after confirming the password.
    await http().get(`/api/v1/backups/${sealed}/download`).set(as(member)).expect(403);
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    expect((JSON.parse(body(await get(sealed).expect(403)).toString()) as { code: string }).code).toBe("REAUTH_REQUIRED");
  });

  it("never gives away a readable file while the setting changes, and leaves nothing readable behind", async () => {
    const before = await make();
    const rounds = await Promise.all([encrypt(false), make(), get(before), encrypt(true), make(), encrypt(false), make(), get(before), encrypt(true)]);
    for (const response of [rounds[2], rounds[7]]) expect(body(response as { body: unknown }).includes(SECRET)).toBe(false);
    for (const id of [rounds[1], rounds[4], rounds[6]] as string[]) {
      const isPlain = readFileSync((await record(id)).filePath).includes(SECRET);
      const response = await get(id);
      expect(response.status).toBe(isPlain ? 409 : 200);
      expect(body(response).includes(SECRET)).toBe(false);
    }
    // A failed encryption writes nothing in its place, and a refused download left no copy.
    const files = readdirSync(backups()).sort();
    keys("");
    await http().post("/api/v1/backups").set(as()).send({}).expect(409);
    expect(readdirSync(backups()).sort()).toEqual(files);
    expect(readdirSync(ctx.tempDir).filter((name) => name.startsWith(".kost-"))).toEqual([]);
  });

  it("gives backups made in the same millisecond a file each, so none replaces another", async () => {
    // A fast server makes several within one millisecond; here the clock stands still.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
    try {
      await encrypt(true).expect(200);
      const ids = [await make(), await make(), ...await Promise.all([make(), make(), make()])];
      const records = await Promise.all(ids.map(record));
      const answers: number[] = [];
      for (const id of ids) answers.push((await get(id)).status);
      expect({ files: new Set(records.map((made) => made.filePath)).size, answers }).toEqual({ files: 5, answers: [200, 200, 200, 200, 200] });
      for (const made of records) expect(filePart(made.filePath)).toEqual({ size: Number(made.sizeBytes), sha256: made.checksumSha256 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps readable backups that exist, and their retention", async () => {
    await encrypt(false).expect(200);
    const manual = await record(await make());
    const old = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const expired = await writeScheduledBackup(ctx.prisma, householdId, old);
    await encrypt(true).expect(200);
    const digest = (path: string) => filePart(path).sha256;
    await writeScheduledBackup(ctx.prisma, householdId);
    expect(await pruneScheduledBackups(ctx.prisma, householdId, 30)).toBeGreaterThanOrEqual(1);
    expect(existsSync(expired.filePath)).toBe(false);
    expect(digest(manual.filePath)).toBe(manual.checksumSha256);
    expect(readFileSync(manual.filePath).includes(SECRET)).toBe(true);
  });

  it("does not carry a readable set out in a signed file either", async () => {
    // What earlier versions gave: a file that says it is proven, around readable parts.
    await encrypt(false).expect(200);
    const plain = await record(await make());
    await encrypt(true).expect(200);
    const parts = { database: filePart(plain.filePath), files: [] };
    const id = await plant(Buffer.concat([bundleHeader(signManifest(parts)), readFileSync(plain.filePath)]), { fileName: "earlier.kostset" });
    await refused(id, 409, "BACKUP_SERVER_ONLY");
  });
});
