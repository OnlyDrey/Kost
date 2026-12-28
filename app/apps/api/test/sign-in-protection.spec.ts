/** Guessing passwords is limited everywhere, without revealing accounts or keeping people out (IPA-23, IPA-29). */
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scryptSync } from "node:crypto";
import { SignInBackoff } from "../src/modules/auth/sign-in-backoff";
import { legacyRecoveryCodeHash, needsRehash, recoveryCodeHash } from "../src/modules/auth/crypto.util";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";

describe("waiting after repeated failures", () => {
  it("doubles the wait each round for one address and user name, and forgets it after success or a quiet day", () => {
    let now = 1_000_000;
    const minute = 60_000;
    const backoff = new SignInBackoff(() => now);
    const fail = (times: number) => { for (let i = 0; i < times; i++) backoff.failed("a|x", 5, 15 * minute); };
    fail(4);
    expect(backoff.isWaiting("a|x")).toBe(false);
    for (const wait of [15, 30, 60]) {
      fail(wait === 15 ? 1 : 5);
      now += wait * minute - 1;
      expect(backoff.isWaiting("a|x")).toBe(true);
      expect(backoff.isWaiting("b|x") || backoff.isWaiting("a|y")).toBe(false);
      now += 1;
      expect(backoff.isWaiting("a|x")).toBe(false);
    }
    now += 24 * 60 * minute;
    fail(5);
    now += 15 * minute;
    expect(backoff.isWaiting("a|x")).toBe(false);
    fail(5);
    backoff.succeeded("a|x");
    expect(backoff.isWaiting("a|x")).toBe(false);
  });
});

describe("sign-in protection", () => {
  let ctx: TestContext;
  let userId = "";
  const http = () => request(ctx.app.getHttpServer());
  const signIn = (password: string, extra: object = {}) => http().post("/api/v1/auth/login").send({ identifier: "a_fixture", password, ...extra });
  const user = () => ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Sign-in fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    userId = init.body.user.id;
  }, 60_000);
  beforeEach(async () => {
    vi.restoreAllMocks();
    await ctx.prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0, lockedUntil: null } });
  });
  afterAll(() => ctx.cleanup());

  it("gives all attempts back when a lock has ended", async () => {
    await ctx.prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 5, lockedUntil: new Date(Date.now() - 1000) } });
    await signIn("wrong password value").expect(401);
    expect(await user()).toMatchObject({ failedLoginCount: 1, lockedUntil: null });
    await signIn(PASSWORD).expect(200);
  });

  it("counts wrong passwords in a renewed sign-in, and ends the session that used them up", async () => {
    const token = (await signIn(PASSWORD).expect(200)).body.accessToken as string;
    const other = (await signIn(PASSWORD).expect(200)).body.accessToken as string;
    const as = (bearer: string, path: string, body: object) => http().post(`/api/v1${path}`).set("Authorization", `Bearer ${bearer}`).send(body);
    for (let i = 0; i < 4; i++) await as(token, "/auth/reauthenticate", { password: "wrong password value" }).expect(401);
    expect((await user()).failedLoginCount).toBe(4);
    await as(token, "/auth/password", { currentPassword: "wrong password value", newPassword: "Another synthetic passphrase" }).expect(401);
    expect((await user()).lockedUntil).not.toBeNull();
    await http().get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(401);
    await http().get("/api/v1/auth/me").set("Authorization", `Bearer ${other}`).expect(200);
    // Not even the right password confirms anything while the account is locked.
    await as(other, "/auth/reauthenticate", { password: PASSWORD }).expect(401);
  });

  it("strengthens an earlier password hash and recovery code when they are used", async () => {
    const salt = Buffer.from("00112233445566778899aabbccddeeff", "hex");
    const old = `scrypt$16384$8$1$${salt.toString("hex")}$${scryptSync(PASSWORD, salt, 64).toString("hex")}`;
    await ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash: old } });
    expect(needsRehash(old)).toBe(true);
    await signIn("wrong password value").expect(401);
    expect((await user()).passwordHash).toBe(old);
    await signIn(PASSWORD).expect(200);
    const { passwordHash } = await user();
    expect(needsRehash(passwordHash)).toBe(false);
    await signIn(PASSWORD).expect(200);
    expect((await user()).passwordHash).toBe(passwordHash);

    await ctx.prisma.totpSecret.create({ data: { userId, encryptedSecret: "unused", isEnabled: true } });
    await ctx.prisma.recoveryCode.createMany({ data: [
      { userId, codeHash: legacyRecoveryCodeHash(userId, "ABCD-EFGH") }, { userId, codeHash: await recoveryCodeHash(userId, "JKLM-NPQR") },
    ] });
    for (const recoveryCode of ["abcd efgh", "JKLMNPQR"]) {
      await signIn(PASSWORD, { recoveryCode }).expect(200);
      expect((await signIn(PASSWORD, { recoveryCode })).body.code).toBe("INVALID_TOTP_CODE");
    }
    await ctx.prisma.totpSecret.delete({ where: { userId } });
  });
});
