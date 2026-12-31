import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { basename, join, resolve } from "path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptBufferWithPassword, encryptBufferWithPassword } from "../src/modules/auth/crypto.util";
import { bundleHeader, filePart, isBackupBundle, signManifest, unpackBackupBundle } from "../src/modules/data/backup-bundle";
import { decryptBackup, configuredBackupKeys } from "../src/modules/data/backup-crypto";
import { restoreUploadSet, uploadManifestFor, uploadsDirFor, writeBackupSet } from "../src/modules/data/backup-files";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

/** A 1x1 PNG. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const IMAGE = Buffer.from(PNG, "base64");
const root = resolve(__dirname, "..");

interface Stored { path: string; content: Buffer }
const part = (content: Buffer) => ({ size: content.length, sha256: createHash("sha256").update(content).digest("hex") });
/** A set put together and signed with this installation's own key, whatever it holds. */
const pack = (database: Buffer, files: Stored[]) => Buffer.concat([
  bundleHeader(signManifest({ database: part(database), files: files.map((file) => ({ path: file.path, ...part(file.content) })) })),
  database, ...files.map((file) => file.content),
]);

/** Every ordinary backup holds the uploaded images, and restores them (O4). */
describe("complete backups", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  const password = "Synthetic-only-complete-password";
  const archivePassword = "Synthetic-archive-password";
  const api = () => request(ctx.app.getHttpServer());
  const avatars = () => join(ctx.tempDir, "uploads", "avatars");
  const backups = () => join(ctx.tempDir, "backups");
  const loseImages = () => { for (const name of readdirSync(avatars())) rmSync(join(avatars(), name)); };
  const avatar = () => api().get("/api/v1/me/avatar").set(auth);
  const restore = (body: object) => api().post("/api/v1/backups/restore").set(auth).send({ confirmRestore: true, ...body });
  const marks = () => ctx.prisma.category.count({ where: { name: "Fixture marker" } });
  const mark = () => api().post("/api/v1/registers/categories").set(auth).send({ name: "Fixture marker" }).expect(201);

  async function create(body: object = {}) {
    const { body: record } = await api().post("/api/v1/backups").set(auth).send(body).expect(201);
    return ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id: record.id as string } });
  }
  /** As the application made it until a password could no longer be chosen there, and as the server command still can. */
  async function keptWithPassword() {
    const filePath = join(ctx.tempDir, "backups", `password-${Math.random().toString(36).slice(2)}.sqlite.kostenc`);
    const written = await writeBackupSet(ctx.prisma, filePath, {
      uploadDir: join(ctx.tempDir, "uploads"), stagingParent: ctx.tempDir, password: archivePassword,
      seal: { seal: (plain) => encryptBufferWithPassword(plain, archivePassword), open: (sealed) => decryptBufferWithPassword(sealed, archivePassword) },
    });
    const { id: householdId } = await ctx.prisma.household.findFirstOrThrow();
    return ctx.prisma.backupRecord.create({ data: {
      householdId, fileName: basename(filePath), filePath, sizeBytes: BigInt(written.sizeBytes), checksumSha256: written.sha256, isEncrypted: true, schemaVersion: "3.0.0",
    } });
  }
  async function download(id: string) {
    const response = await api().get(`/api/v1/backups/${id}/download`).set(auth).buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      }).expect(200);
    const body = response.body as Buffer;
    expect(response.headers["x-backup-sha256"]).toBe(createHash("sha256").update(body).digest("hex"));
    return { body, fileName: String(response.headers["content-disposition"]) };
  }
  /** The stored database and files of a downloaded set. */
  function unpack(bundle: Buffer) {
    const directory = mkdtempSync(join(ctx.tempDir, "unpacked-"));
    const file = join(directory, "bundle");
    writeFileSync(file, bundle);
    const parts = unpackBackupBundle(file, (index) => join(directory, `part-${index}`));
    return {
      database: readFileSync(parts.database),
      files: parts.files.map(({ path, source }) => ({ path, content: readFileSync(source) })),
    };
  }
  const isBundle = (content: Buffer) => {
    const file = join(ctx.tempDir, "downloaded");
    writeFileSync(file, content);
    return isBackupBundle(file);
  };
  const tool = (script: string, args: string[], env: Record<string, string> = {}) => {
    const windows = process.platform === "win32";
    return execFileSync(join(root, "node_modules", ".bin", windows ? "tsx.cmd" : "tsx"),
      [join(root, "src", "cli", script), ...args],
      { cwd: root, encoding: "utf8", shell: windows, env: { ...process.env, ...env } });
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Complete fixture", adminDisplayName: "Fixture Owner", adminUsername: "complete_owner",
        adminPassword: password, initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    await api().put("/api/v1/me/avatar").set(auth).send({ imageBase64: PNG }).expect(200);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("saves the images with a manual backup, sealed like the database", async () => {
    const record = await create();
    const set = join(uploadsDirFor(record.filePath), "avatars");
    const [name] = readdirSync(set);
    expect(name).toMatch(/\.png\.kostenc$/);
    expect(decryptBackup(readFileSync(join(set, name!)), configuredBackupKeys().all)).toEqual(IMAGE);
    expect(existsSync(uploadManifestFor(uploadsDirFor(record.filePath)))).toBe(true);
    expect(readdirSync(backups()).filter((entry) => entry.endsWith(".partial"))).toEqual([]);
  });

  it("downloads one file that brings data and images back after both are lost", async () => {
    const record = await create();
    const file = await download(record.id);
    expect(file.fileName).toContain(`${record.fileName}.kostset`);
    expect(isBundle(file.body)).toBe(true);
    expect(file.body.includes(IMAGE)).toBe(false);
    await mark();
    loseImages();
    const response = await restore({ archiveBase64: file.body.toString("base64") }).expect(200);
    expect(response.body.uploads).toEqual({ restored: 1, missing: 0 });
    expect(await marks()).toBe(0);
    expect(Buffer.from((await avatar().expect(200)).body)).toEqual(IMAGE);
  });

  it("changes nothing for a damaged, cut short or unsafe download", async () => {
    const good = (await download((await create()).id)).body;
    const parts = unpack(good);
    const flipped = Buffer.from(good);
    flipped[flipped.length - 1]! ^= 1;
    const escaping = pack(parts.database, [{ path: "../outside.kostenc", content: parts.files[0]!.content }]);
    const planted = pack(parts.database, [{ path: "avatars/planted.png", content: IMAGE }]);
    await mark();
    loseImages();
    for (const bad of [flipped, good.subarray(0, good.length - 10), escaping, planted]) {
      const refused = await restore({ archiveBase64: bad.toString("base64") });
      expect([refused.status, refused.body.code]).toEqual([400, "INVALID_BACKUP_ARCHIVE"]);
    }
    expect(await marks()).toBe(1);
    expect(readdirSync(avatars())).toEqual([]);
    expect(existsSync(join(ctx.tempDir, "outside"))).toBe(false);
    const source = join(ctx.tempDir, "outside-source");
    writeFileSync(source, IMAGE);
    expect(() => restoreUploadSet([{ path: "../outside", source }], avatars())).toThrow(/unsafe name/);
    await restore({ archiveBase64: good.toString("base64") }).expect(200);
    await avatar().expect(200);
  });

  it("restores a password backup kept on the server, images included, with its password only", async () => {
    const record = await keptWithPassword();
    const set = join(uploadsDirFor(record.filePath), "avatars");
    expect(readFileSync(join(set, readdirSync(set)[0]!)).subarray(0, 8).toString("ascii")).toBe("KOSTENC1");
    await api().get(`/api/v1/backups/${record.id}/download`).set(auth).expect(409);
    loseImages();
    expect((await restore({ backupId: record.id }).expect(400)).body.code).toBe("BACKUP_PASSWORD_REQUIRED");
    expect((await restore({ backupId: record.id, password: "not-the-password" }).expect(400)).body.code).toBe("BACKUP_DECRYPT_FAILED");
    expect(readdirSync(avatars())).toEqual([]);
    const response = await restore({ backupId: record.id, password: archivePassword }).expect(200);
    expect(response.body.uploads).toEqual({ restored: 1, missing: 0 });
  });

  it("holds the images in the safety copy taken before a restore", async () => {
    await restore({ backupId: (await create()).id }).expect(200);
    const safety = await ctx.prisma.backupRecord.findFirstOrThrow({
      where: { trigger: "PRE_RESTORE" }, orderBy: { createdAt: "desc" },
    });
    expect(readdirSync(join(uploadsDirFor(safety.filePath), "avatars"))).toHaveLength(1);
  });

  it("leaves no backup behind when an image cannot be saved", async () => {
    const target = join(backups(), "failing.sqlite.kostenc");
    let sealedFiles = 0;
    await expect(writeBackupSet(ctx.prisma, target, {
      uploadDir: join(ctx.tempDir, "uploads"), stagingParent: ctx.tempDir,
      seal: {
        seal: (plain) => {
          if (plain.equals(IMAGE) && sealedFiles++ === 0) throw new Error("synthetic sealing failure");
          return plain;
        },
        open: (sealed) => sealed,
      },
    })).rejects.toThrow("synthetic sealing failure");
    expect(readdirSync(backups()).filter((entry) => entry.startsWith("failing"))).toEqual([]);
  });

  it("does not let a chosen file name touch a registered backup or its images", async () => {
    const record = await create();
    const plainName = record.filePath.replace(/\.kostenc$/, "");
    const before = readdirSync(backups(), { recursive: true }).map(String).sort();
    for (const out of [plainName, join(uploadsDirFor(record.filePath), "avatars", "extra.sqlite")]) {
      expect(() => tool("backup.ts", ["--out", out])).toThrow(/registered backup/);
    }
    expect(readdirSync(backups(), { recursive: true }).map(String).sort()).toEqual(before);
    expect(filePart(record.filePath).sha256).toBe(record.checksumSha256);
    await download(record.id);

    // A name of the operator's own is still replaced.
    const own = join(backups(), "nightly.sqlite");
    tool("backup.ts", ["--out", own]);
    const first = filePart(`${own}.kostenc`).sha256;
    tool("backup.ts", ["--out", own]);
    expect(filePart(`${own}.kostenc`).sha256).not.toBe(first);
    await download(record.id);
  }, 120_000);

  it("lists, downloads and restores backups that carry the names of earlier versions", async () => {
    const made = await create();
    const fileName = "kost-backup-2026-12-20T03-15-00-123Z.sqlite.kostenc";
    const filePath = join(backups(), fileName);
    for (const suffix of ["", ".uploads", ".uploads.sha256.json"]) cpSync(made.filePath + suffix, filePath + suffix, { recursive: true });
    const { id: householdId } = await ctx.prisma.household.findFirstOrThrow();
    const earlier = await ctx.prisma.backupRecord.create({ data: { ...made, id: undefined, householdId, fileName, filePath } });
    const listed = (await api().get("/api/v1/backups").set(auth).expect(200)).body.items as Array<{ id: string; availability: string }>;
    expect(listed.find((item) => item.id === earlier.id)?.availability).toBe("DOWNLOAD");
    expect((await download(earlier.id)).fileName).toContain(`${fileName}.kostset`);
    loseImages();
    expect((await restore({ backupId: earlier.id }).expect(200)).body.uploads).toEqual({ restored: 1, missing: 0 });
  });

  it("leaves nothing behind when the list of what was saved cannot be written", async () => {
    const target = join(backups(), "unlisted.sqlite");
    const signingKeys = ["BACKUP_ENCRYPTION_KEY", "APP_ENCRYPTION_KEY"].map((name) => [name, process.env[name]] as const);
    try {
      // Signing comes last, after the database and its images are in place.
      await expect(writeBackupSet(ctx.prisma, target, {
        uploadDir: join(ctx.tempDir, "uploads"), stagingParent: ctx.tempDir,
        verify: async () => { process.env["BACKUP_ENCRYPTION_KEY"] = "not-a-key"; },
      })).rejects.toThrow();
    } finally {
      for (const [name, value] of signingKeys) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    expect(readdirSync(backups()).filter((entry) => entry.startsWith("unlisted"))).toEqual([]);
  });

  it("saves and restores images from the command line, and leaves them out only when asked", () => {
    const out = join(backups(), "from-cli.sqlite");
    expect(tool("backup.ts", ["--out", out, "--verify"])).toContain("1 uploaded file(s)");
    const written = `${out}.kostenc`;
    expect(readdirSync(join(uploadsDirFor(written), "avatars"))).toHaveLength(1);

    const databaseOnly = join(backups(), "from-cli-only.sqlite");
    expect(tool("backup.ts", ["--out", databaseOnly, "--database-only"])).toContain("database only");
    // One file and nothing beside it, or retention would never expire a recovery set (PD-20).
    expect(readdirSync(backups()).filter((name) => name.startsWith("from-cli-only"))).toEqual(["from-cli-only.sqlite.kostenc"]);

    const bundleFile = join(ctx.tempDir, "moved.kostset");
    writeFileSync(bundleFile, pack(readFileSync(written), readdirSync(join(uploadsDirFor(written), "avatars"))
      .map((name) => ({ path: `avatars/${name}`, content: readFileSync(join(uploadsDirFor(written), "avatars", name)) }))));
    const target = join(ctx.tempDir, "cli-target");
    expect(tool("restore.ts", ["--confirm-stopped", "--file", bundleFile], {
      DATABASE_URL: `file:${join(ctx.tempDir, "cli-restored.db")}`, UPLOAD_DIR: target,
    })).toContain("1 uploaded file(s) restored");
    const [image] = readdirSync(join(target, "avatars"));
    expect(readFileSync(join(target, "avatars", image!))).toEqual(IMAGE);

    const readable = join(ctx.tempDir, "readable");
    tool("decrypt-backup.ts", ["--in", bundleFile, "--out", readable]);
    expect(readFileSync(join(readable, "database.sqlite")).subarray(0, 15).toString()).toBe("SQLite format 3");
    expect(readFileSync(join(readable, "uploads", "avatars", image!))).toEqual(IMAGE);
  }, 120_000);

  it("restores a readable backup from the server only, and downloads one file for a backup without images", async () => {
    await api().put("/api/v1/backups/encryption").set(auth).send({ enabled: false, acknowledgeUnencrypted: true }).expect(200);
    const plain = await create();
    const set = join(uploadsDirFor(plain.filePath), "avatars");
    expect(readFileSync(join(set, readdirSync(set)[0]!))).toEqual(IMAGE);
    await api().get(`/api/v1/backups/${plain.id}/download`).set(auth).expect(409);
    loseImages();
    expect((await restore({ backupId: plain.id }).expect(200)).body.uploads).toEqual({ restored: 1, missing: 0 });

    await api().put("/api/v1/backups/encryption").set(auth).send({ enabled: true }).expect(200);
    await api().delete("/api/v1/me/avatar").set(auth).expect(200);
    for (const name of readdirSync(avatars())) rmSync(join(avatars(), name));
    const without = await create();
    const file = await download(without.id);
    expect(file.body).toEqual(readFileSync(without.filePath));
    expect(file.fileName).not.toContain("kostset");
  });
});
