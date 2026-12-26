import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "SyntheticOwnName2026";

describe("own name, edited from two sessions (O5.9)", () => {
  let ctx: TestContext;
  let first = "";
  let second = "";
  let participantId = "";

  const http = () => request(ctx.app.getHttpServer());
  const save = (token: string, body: Record<string, unknown>) =>
    http().patch("/api/v1/me/profile").set("Authorization", `Bearer ${token}`).send(body);
  const stored = () => ctx.prisma.participant.findUniqueOrThrow({ where: { id: participantId } });

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http()
      .post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx))
      .send({
        householdName: "Fictional Household",
        adminFirstName: "Robin",
        adminLastName: "Example",
        adminDisplayName: "Robin",
        adminUsername: "robin",
        adminPassword: PASSWORD,
        initialPeriodKey: "2026-12",
      })
      .expect(201);
    first = init.body.accessToken;
    participantId = init.body.user.participantId;
    const other = await http().post("/api/v1/auth/login").send({ identifier: "robin", password: PASSWORD }).expect(200);
    second = other.body.accessToken;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("refuses the session that saves from an old name, and keeps the newer one", async () => {
    const { version } = await stored();
    await save(first, { firstName: "Kim", lastName: "Example", version }).expect(200);
    const refused = await save(second, { firstName: "Sam", lastName: "Example", version }).expect(409);
    expect(refused.body).toMatchObject({ code: "VERSION_CONFLICT", currentVersion: version + 1 });
    expect((await stored()).firstName).toBe("Kim");
    // Having read the current record, the second session may save.
    await save(second, { firstName: "Sam", lastName: "Example", version: version + 1 }).expect(200);
    expect((await stored()).firstName).toBe("Sam");
  });

  it("lets only one of two simultaneous saves through", async () => {
    const { version } = await stored();
    const results = await Promise.all([
      save(first, { firstName: "Alex", version }),
      save(second, { firstName: "Noor", version }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const after = await stored();
    expect(after.version).toBe(version + 1);
    expect(after.firstName).toBe(results[0]!.status === 200 ? "Alex" : "Noor");
  });

  it("does not accept a name without the version it was read at", async () => {
    const before = await stored();
    await save(first, { firstName: "Jo" }).expect(409);
    await save(first, { displayName: "Jo" }).expect(409);
    expect(await stored()).toEqual(before);
  });
});
