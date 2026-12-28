/** The read-only access report used when misuse is suspected. */
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessReport } from "../src/cli/access-report";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";

describe("access report", () => {
  let ctx: TestContext;
  let token = "";
  let userId = "";
  const http = () => request(ctx.app.getHttpServer());
  const report = async (since?: number) => {
    const copy = join(ctx.tempDir, `report-${Math.random()}.db`);
    await ctx.prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
    copyFileSync(ctx.dbPath, copy);
    const hash = () => createHash("sha256").update(readFileSync(copy)).digest("hex");
    const before = hash();
    const result = accessReport(copy, since);
    expect(hash()).toBe(before);
    return result;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Report fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    token = init.body.accessToken; userId = init.body.user.id;
    const household = await ctx.prisma.household.findFirstOrThrow();
    await ctx.prisma.accessGrant.create({ data: { householdId: household.id, userId, grantedByUserId: userId, module: "*", action: "*" } });
    await http().post("/api/v1/auth/login").send({ identifier: "a_fixture", password: "wrong password value" }).expect(401);
    await http().post("/api/v1/auth/login").send({ identifier: "a_fixture", password: PASSWORD }).expect(200);
  }, 60_000);
  afterAll(() => ctx.cleanup());

  it("shows accounts, sign-ins by address, grants and changes, and leaves the file alone", async () => {
    const result = await report();
    expect(result.accounts).toEqual([expect.objectContaining({ username: "a_fixture", active: 1, roles: "admin", twoFactor: 0, newPassword: 0, newTwoFactor: 0, openSessions: 2 })]);
    expect(result.signIns).toEqual(expect.arrayContaining([
      expect.objectContaining({ username: "a_fixture", event: "LOGIN_FAILED", times: 1 }),
      expect.objectContaining({ username: "a_fixture", event: "LOGIN_SUCCESS", times: 1, address: expect.stringMatching(/127\.0\.0\.1|::1/), firstUtc: expect.stringMatching(/^20\d\d-\d\d-\d\d \d\d:\d\d$/) }),
    ]));
    expect(result.grants).toEqual([expect.objectContaining({ recipient: "a_fixture", givenBy: "a_fixture", module: "*", action: "*", effect: "ALLOW", state: "active" })]);
    expect(JSON.stringify(result)).not.toMatch(/scrypt|password_hash|token_hash/);
  });

  it("tells who has a new password since a date", async () => {
    const start = Date.now();
    const { householdId } = await ctx.prisma.participant.findFirstOrThrow();
    await ctx.prisma.securityEvent.create({ data: { householdId, targetUserId: userId, actorName: "operator-cli", eventType: "ADMIN_CLI_RECOVERY", severity: "HIGH", metadataJson: "{}" } });
    const started = await report(start);
    expect(started.changes.map((row) => row.event)).toContain("ADMIN_CLI_RECOVERY");
    expect(started.accounts[0], "a recovery that was only started").toMatchObject({ newPassword: 0 });
    await http().post("/api/v1/auth/password").set("Authorization", `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: "Another-synthetic-passphrase-2026" }).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await report(start)).accounts[0]).toMatchObject({ newPassword: 1 });
    expect((await report(Date.now() + 1000)).accounts[0]).toMatchObject({ newPassword: 0 });
    expect((await report(start)).changes.map((row) => row.event)).toContain("PASSWORD_CHANGED");
  });
});
