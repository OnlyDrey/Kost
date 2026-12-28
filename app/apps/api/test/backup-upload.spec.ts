import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { connect, type AddressInfo } from "net";
import { join } from "path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bundleHeader, filePart, parseManifest, signManifest, type SignedManifest,
} from "../src/modules/data/backup-bundle";
import { uploadManifestFor, uploadsDirFor } from "../src/modules/data/backup-files";
import { resetEnvCache } from "../src/config/env";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

/** A 1x1 PNG. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const IMAGE = Buffer.from(PNG, "base64");

/** A backup file is uploaded as a stream, proven whole, and restored; anything else changes nothing (O6.3). */
describe("backup upload and restore", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let token = "";
  const password = "Synthetic-only-upload-password";
  const api = () => request(ctx.app.getHttpServer());
  const avatars = () => join(ctx.tempDir, "uploads", "avatars");
  const loseImages = () => { for (const name of readdirSync(avatars())) rmSync(join(avatars(), name)); };
  const marks = () => ctx.prisma.category.count({ where: { name: "Fixture marker" } });
  const mark = () => api().post("/api/v1/registers/categories").set(auth).send({ name: "Fixture marker" }).expect(201);
  const leftovers = () => readdirSync(ctx.tempDir).filter((name) => /^\.kost-restore-(upload|incoming)-/.test(name));
  const upload = (file: Buffer, fields: Record<string, string> = { confirmRestore: "true" }) => {
    const sent = api().post("/api/v1/backups/restore/upload").set(auth);
    for (const [name, value] of Object.entries(fields)) sent.field(name, value);
    return sent.attach("backup", file, "backup.kostset");
  };

  async function create(body: object = {}) {
    const { body: record } = await api().post("/api/v1/backups").set(auth).send(body).expect(201);
    return ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id: record.id as string } });
  }
  async function download(id: string) {
    const response = await api().get(`/api/v1/backups/${id}/download`).set(auth).buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      }).expect(200);
    const body = response.body as Buffer;
    expect(response.headers["content-length"]).toBe(String(body.length));
    expect(response.headers["x-backup-sha256"]).toBe(createHash("sha256").update(body).digest("hex"));
    return body;
  }

  /** The parts of a downloaded set, and ways to put them together wrongly. */
  function split(bundle: Buffer) {
    const length = bundle.readUInt32BE(8);
    const signed: SignedManifest = {
      manifest: bundle.subarray(12, 12 + length).toString("utf8"),
      mac: bundle.subarray(12 + length, 44 + length).toString("hex"),
    };
    const manifest = parseManifest(signed.manifest);
    let offset = 44 + length;
    const [database, ...files] = [manifest.database, ...manifest.files].map((part) =>
      bundle.subarray(offset, offset += part.size));
    return { signed, manifest, database: database!, files };
  }
  const join_ = (signed: SignedManifest, ...parts: Buffer[]) => Buffer.concat([bundleHeader(signed), ...parts]);

  beforeAll(async () => {
    process.env["BACKUP_UPLOAD_LIMIT"] = "8mb";
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Upload fixture", adminDisplayName: "Fixture Owner", adminUsername: "upload_owner",
        adminPassword: password, initialPeriodKey: "2026-12",
      }).expect(201);
    token = init.body.accessToken as string;
    auth = { Authorization: "Bearer " + token };
    await api().put("/api/v1/me/avatar").set(auth).send({ imageBase64: PNG }).expect(200);
    // A second saved file, so that order can be changed.
    mkdirSync(join(ctx.tempDir, "uploads", "artwork"), { recursive: true });
    writeFileSync(join(ctx.tempDir, "uploads", "artwork", "synthetic.png"), "synthetic artwork");
  }, 60_000);
  afterAll(async () => {
    delete process.env["BACKUP_UPLOAD_LIMIT"];
    await ctx?.cleanup();
  });

  it("restores data and images from an uploaded file and leaves no temporary files", async () => {
    const file = await download((await create()).id);
    await mark();
    loseImages();
    const response = await upload(file).expect(200);
    expect(response.body.uploads).toEqual({ restored: 1, missing: 0 });
    expect(await marks()).toBe(0);
    expect(Buffer.from((await api().get("/api/v1/me/avatar").set(auth).expect(200)).body)).toEqual(IMAGE);
    expect(leftovers()).toEqual([]);
  });

  it("keeps the 2 MB limit for ordinary requests and takes larger backup files", async () => {
    const large = Buffer.alloc(3 * 1024 * 1024, 1);
    await api().post("/api/v1/backups/restore").set(auth)
      .send({ confirmRestore: true, archiveBase64: large.toString("base64") }).expect(413);
    expect((await upload(large).expect(400)).body.code).toBe("INVALID_BACKUP_ARCHIVE");
    await upload(Buffer.alloc(9 * 1024 * 1024, 1)).expect(413);
    expect(leftovers()).toEqual([]);
  });

  it("refuses a file with a part missing, replaced, moved or added", async () => {
    const good = await download((await create()).id);
    const { signed, manifest, database, files } = split(good);
    expect(files.length).toBe(2);
    const flipped = Buffer.from(good);
    flipped[flipped.length - 1]! ^= 1;
    const other = await download((await create()).id);
    // Checksums that agree with the parts, under a MAC nobody here made.
    const forged = { ...signed, manifest: JSON.stringify({ ...manifest, files: [manifest.files[0]] }) };
    await mark();
    loseImages();
    const bad: Array<[string, Buffer]> = [
      ["cut short", good.subarray(0, good.length - 10)],
      ["a changed byte", flipped],
      ["a file left out", join_(signed, database, files[0]!)],
      ["files in another order", join_(signed, database, files[1]!, files[0]!)],
      ["the database of another backup", join_(signed, split(other).database, ...files)],
      ["something appended", Buffer.concat([good, Buffer.from("x")])],
      ["a manifest changed to fit", join_(forged, database, files[0]!)],
      ["an unsafe name", join_({ ...signed, manifest: signed.manifest.replace("artwork/", "../") }, database, ...files)],
    ];
    for (const [name, file] of bad) {
      const refused = await upload(file);
      expect([name, refused.status, refused.body.code]).toEqual([name, 400, "INVALID_BACKUP_ARCHIVE"]);
    }
    expect(await marks()).toBe(1);
    expect(readdirSync(avatars())).toEqual([]);
    expect(leftovers()).toEqual([]);
    await upload(good).expect(200);
  });

  it("refuses a set made with a key this installation does not have, and says which kind", async () => {
    const good = await download((await create()).id);
    const { manifest, database, files } = split(good);
    /** Signed as another installation would, then this one's keys are put back. */
    const signedWith = (keys: Record<string, string>) => {
      const held = Object.keys(keys).map((name) => [name, process.env[name]!] as const);
      Object.assign(process.env, keys);
      resetEnvCache();
      const signed = signManifest(manifest);
      for (const [name, value] of held) process.env[name] = value;
      resetEnvCache();
      return signed;
    };
    for (const [keys, code] of [
      [{ BACKUP_ENCRYPTION_KEY: "5d".repeat(32) }, "BACKUP_KEY_UNKNOWN"],
      [{ BACKUP_ENCRYPTION_KEY: "", APP_ENCRYPTION_KEY: "6e".repeat(32) }, "BACKUP_UNAUTHENTICATED"],
    ] as const) {
      const refused = await upload(join_(signedWith(keys), database, ...files)).expect(400);
      expect(refused.body.code).toBe(code);
    }
  });

  it("asks for the password of a password backup and uses it for the whole set", async () => {
    const { manifest, database, files } = split(await download((await create()).id));
    const file = join_(signManifest(manifest, "Synthetic-archive-password"), database, ...files);
    await mark();
    loseImages();
    expect((await upload(file).expect(400)).body.code).toBe("BACKUP_PASSWORD_REQUIRED");
    expect((await upload(file, { confirmRestore: "true", password: "not-the-password" }).expect(400)).body.code)
      .toBe("BACKUP_DECRYPT_FAILED");
    expect(await marks()).toBe(1);
    const response = await upload(file, { confirmRestore: "true", password: "Synthetic-archive-password" }).expect(200);
    expect(response.body.uploads).toEqual({ restored: 1, missing: 0 });
  });

  it("refuses a server backup whose saved files were added to, removed or re-listed", async () => {
    const record = await create();
    const set = uploadsDirFor(record.filePath);
    const byId = () => api().post("/api/v1/backups/restore").set(auth).send({ backupId: record.id, confirmRestore: true });
    const planted = join(set, "avatars", "planted.png.kostenc");
    writeFileSync(planted, "planted");
    expect((await byId().expect(400)).body.code).toBe("INVALID_BACKUP_ARCHIVE");
    rmSync(planted);
    const manifestFile = uploadManifestFor(set);
    const original = readFileSync(manifestFile, "utf8");
    const listed = JSON.parse(original) as SignedManifest;
    writeFileSync(manifestFile, JSON.stringify({ ...listed, manifest: JSON.stringify({
      ...parseManifest(listed.manifest), database: filePart(record.filePath), files: [] }) }));
    expect((await byId().expect(400)).body.code).toBe("INVALID_BACKUP_ARCHIVE");
    writeFileSync(manifestFile, original);
    rmSync(set, { recursive: true });
    expect((await byId().expect(400)).body.code).toBe("INVALID_BACKUP_ARCHIVE");
    await api().get(`/api/v1/backups/${record.id}/download`).set(auth).expect(500);
    expect(leftovers()).toEqual([]);
  });

  it("lets only a confirmed administrator send a file", async () => {
    const file = Buffer.from("anything");
    await api().post("/api/v1/backups/restore/upload").field("confirmRestore", "true")
      .attach("backup", file, "a").expect(401);
    const memberAccount = await api().post("/api/v1/users").set(auth)
      .send({ displayName: "Reader", username: "upload_reader", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, memberAccount, "MemberPassword!2026");
    const member = (await api().post("/api/v1/auth/login")
      .send({ identifier: "upload_reader", password: "MemberPassword!2026" }).expect(200)).body.accessToken as string;
    await api().post("/api/v1/backups/restore/upload").set({ Authorization: `Bearer ${member}` })
      .field("confirmRestore", "true").attach("backup", file, "a").expect(403);
    await upload(file, {}).expect(400);
    await api().post("/api/v1/backups/restore/upload").set(auth).send({ confirmRestore: "true" }).expect(400);
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    expect((await upload(file).expect(403)).body.code).toBe("REAUTH_REQUIRED");
    await api().post("/api/v1/auth/reauthenticate").set(auth).send({ password }).expect(200);
    expect(leftovers()).toEqual([]);
  });

  it("cleans up an upload that is cut off, and can still restore", async () => {
    const good = await download((await create()).id);
    const { port } = ctx.app.getHttpServer().address() as AddressInfo;
    await new Promise<void>((done, fail) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.write([
          "POST /api/v1/backups/restore/upload HTTP/1.1", "Host: localhost", `Authorization: Bearer ${token}`,
          "Content-Type: multipart/form-data; boundary=cut", "Content-Length: 1000000", "", "--cut",
          'Content-Disposition: form-data; name="backup"; filename="a"', "", "partial content",
        ].join("\r\n"));
        setTimeout(() => { socket.destroy(); done(); }, 300);
      });
      socket.on("error", fail);
    });
    await expect.poll(leftovers).toEqual([]);
    await upload(good).expect(200);
  });

  it("can restore after a download the client did not finish", async () => {
    const good = await download((await create()).id);
    const bulk = join(ctx.tempDir, "uploads", "artwork", "bulk.png");
    // Far more than the sockets can hold, so the server is still sending when the client leaves.
    writeFileSync(bulk, Buffer.alloc(32 * 1024 * 1024));
    const record = await create();
    const { port } = ctx.app.getHttpServer().address() as AddressInfo;
    await new Promise<void>((done, fail) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.write([
          `GET /api/v1/backups/${record.id}/download HTTP/1.1`, "Host: localhost",
          `Authorization: Bearer ${token}`, "", "",
        ].join("\r\n"));
      });
      socket.once("data", () => { socket.destroy(); done(); });
      socket.on("error", fail);
    });
    rmSync(bulk);
    await upload(good).expect(200);
  });

  it("removes what an interrupted restore left when the application starts again", async () => {
    const left = join(ctx.tempDir, ".kost-restore-incoming-interrupted");
    mkdirSync(left);
    writeFileSync(join(left, "database.sqlite"), "synthetic leftover");
    const { DataManagementService } = await import("../src/modules/data/data.service");
    ctx.app.get(DataManagementService).onModuleInit();
    expect(existsSync(left)).toBe(false);
  });
});
