import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-export-password";
type Who = "admin" | "owner" | "reader" | "outsider";

/** An export holds what its reader may read when they ask for it, and nothing else (B4). Synthetic household. */
describe("exports follow ordinary access", () => {
  let ctx: TestContext; let householdId = ""; let child = "";
  const token = {} as Record<Who, string>; const user = {} as Record<Who, string>; const person = {} as Record<Who, string>;
  const group: Record<string, string> = {};
  const http = () => request(ctx.app.getHttpServer());
  const call = (who: Who, method: "get" | "post" | "patch" | "put" | "delete", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return http()[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[who]}`).send(body);
  };
  /** Every way to take many records out at once, with the names of the fixtures each of them holds. */
  const names = (text: string) => [...new Set(text.match(/Fx-[a-z]+-[a-z]+/g) ?? [])].sort();
  const json = async (who: Who) => names((await call(who, "get", "/data/export").expect(200)).text);
  const csv = async (who: Who) => names((await call(who, "get", "/reports/export.csv").expect(200)).text);
  const search = async (who: Who) => names((await call(who, "get", "/search?q=Fx-").expect(200)).text);
  const forecast = async (who: Who) => names((await call(who, "get", "/forecast/expenses?months=2").expect(200)).text);
  const all = (area: string) => ["bill", "group", "loan", "template"].map((kind) => `Fx-${area}-${kind}`);
  const deny = async (who: Who, module: string, action = "read", groupId?: string) =>
    (await call("admin", "post", "/access/grants", { userId: user[who], module, action, effect: "DENY", reason: "Synthetic limit", ...(groupId ? { groupId } : {}) }).expect(201)).body.id as string;
  const share = async (area = "own") => (await call("owner", "post", "/access/private-shares", { targetUserId: user.reader, resourceType: "PRIVATE_GROUP", resourceId: group[area] }).expect(201)).body.id as string;
  const approved = async (scopeModules: string[], accessLevel = "READ") => {
    const { id } = (await call("admin", "post", "/access/temporary-admin", { targetParticipantId: person.owner, reason: "Synthetic support", accessLevel, scopeModules, durationMinutes: 30 }).expect(201)).body;
    await call("owner", "post", `/access/temporary-admin/${id}/review`, { decision: "APPROVED" }).expect(200);
    return id as string;
  };

  /** One bill, template and loan in a group, named after it. */
  const fill = async (area: string, groupId: string, household = householdId) => {
    group[area] = groupId;
    const { prisma } = ctx;
    await prisma.financialGroup.update({ where: { id: groupId }, data: { name: `Fx-${area}-group` } });
    const period = await prisma.period.findFirstOrThrow({ where: { householdId: household } });
    await prisma.expense.create({ data: { householdId: household, groupId, periodId: period.id, periodKey: period.periodKey, name: `Fx-${area}-bill`, dueDate: `${period.periodKey}-10`, finalAmountMinor: 12_300n } });
    await prisma.expenseTemplate.create({ data: { householdId: household, groupId, name: `Fx-${area}-template`, amountMinor: 4_500n, startDate: `${period.periodKey}-01` } });
    await prisma.loan.create({ data: { householdId: household, groupId, name: `Fx-${area}-loan`, loanType: "OTHER", repaymentModel: "SERIAL", originalPrincipalMinor: 100_000n, currentActualBalanceMinor: 90_000n, startDate: `${period.periodKey}-01`, nominalRateBps: 0, scheduledTermMinor: 10_000n, remainingMonths: 9 } });
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Export Fixture", adminDisplayName: "Fixture admin", adminUsername: "admin", adminPassword: PASSWORD, initialPeriodKey: "2026-12" }).expect(201);
    token.admin = init.body.accessToken; user.admin = init.body.user.id; person.admin = init.body.user.participantId;
    householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
    for (const who of ["owner", "reader", "outsider"] as const) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${who}`, username: who, roleKeyOrId: "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      user[who] = made.body.id; person[who] = made.body.participantId;
      token[who] = (await http().post("/api/v1/auth/login").send({ identifier: who, password: PASSWORD }).expect(200)).body.accessToken;
    }
    child = (await call("admin", "post", "/participants", { firstName: "Fixture child" }).expect(201)).body.id;
    const own = async (participantId: string) => (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: participantId } })).id;
    await fill("own", await own(person.owner));
    await fill("mine", await own(person.reader));
    await fill("shared", (await call("admin", "post", "/groups", { name: "Fixture shared", type: "SHARED", memberParticipantIds: [person.owner, person.reader] }).expect(201)).body.id);
    await fill("other", (await call("admin", "post", "/groups", { name: "Fixture other", type: "SHARED", memberParticipantIds: [person.outsider] }).expect(201)).body.id);
    const childGroup = await ctx.prisma.financialGroup.findFirst({ where: { ownerParticipantId: child } });
    await fill("child", childGroup?.id ?? (await ctx.prisma.financialGroup.create({ data: { householdId, name: "x", type: "PRIVATE", ownerParticipantId: child } })).id);
    const elsewhere = await ctx.prisma.household.create({ data: { name: "Fixture elsewhere" } });
    await ctx.prisma.period.create({ data: { householdId: elsewhere.id, periodKey: "2026-12" } });
    await fill("elsewhere", (await ctx.prisma.financialGroup.create({ data: { householdId: elsewhere.id, name: "x", type: "SHARED" } })).id, elsewhere.id);
  }, 60_000);
  beforeEach(async () => {
    await ctx.prisma.accessGrant.deleteMany(); await ctx.prisma.temporaryAdminAccess.deleteMany();
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
  });
  afterAll(async () => { await ctx?.cleanup(); });

  it("gives people their own private finances and their groups', in every kind of export", async () => {
    expect(await json("owner")).toEqual([...all("own"), ...all("shared")]);
    expect(await json("reader")).toEqual([...all("mine"), ...all("shared")]);
    expect(await json("outsider")).toEqual(all("other"));
    expect(await csv("owner")).toEqual(["Fx-own-bill", "Fx-own-group", "Fx-shared-bill", "Fx-shared-group"]);
    expect(await search("owner")).toEqual(["own", "shared"].flatMap((area) => ["bill", "loan", "template"].map((kind) => `Fx-${area}-${kind}`)));
    expect(await forecast("owner")).toEqual(["Fx-own-template", "Fx-shared-template"]);
  });

  it("gives an administrator nobody's private finances, whatever is asked for", async () => {
    for (const found of [await json("admin"), await csv("admin"), await search("admin"), await forecast("admin")]) {
      expect(found.length).toBeGreaterThan(0);
      expect(found.filter((name) => /-(own|mine|child|elsewhere)-/.test(name))).toEqual([]);
    }
    for (const area of ["own", "child", "elsewhere"]) {
      const refused = await call("admin", "get", `/reports/export.csv?groupId=${group[area]}`).expect(403);
      expect(refused.text).not.toContain("Fx-");
    }
    // There is no wider export to ask for: what the request adds changes nothing.
    const wide = await call("admin", "get", `/data/export?all=true&groupId=${group.own}&participantId=${person.owner}&includePrivate=true`);
    expect(names(wide.text).filter((name) => name.includes("-own-"))).toEqual([]);
  });

  it("follows temporary access: its areas, its end and its withdrawal", async () => {
    const id = await approved(["expenses"]);
    // Bills only: neither loans nor templates were opened.
    expect((await json("admin")).filter((name) => name.includes("-own-"))).toEqual(["Fx-own-bill"]);
    expect((await search("admin")).filter((name) => name.includes("-own-"))).toEqual(["Fx-own-bill"]);
    expect((await forecast("admin")).filter((name) => name.includes("-own-"))).toEqual([]);
    expect((await json("admin")).filter((name) => name.includes("-mine-"))).toEqual([]);
    await ctx.prisma.temporaryAdminAccess.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await json("admin")).filter((name) => name.includes("-own-"))).toEqual([]);

    const next = await approved(["expenses", "loans"]);
    expect((await json("admin")).filter((name) => name.includes("-own-"))).toEqual(["Fx-own-bill", "Fx-own-loan"]);
    await call("owner", "delete", `/access/temporary-admin/${next}`).expect((response) => expect(response.status).toBeLessThan(300));
    for (const found of [await json("admin"), await csv("admin"), await search("admin")]) expect(found.filter((name) => name.includes("-own-"))).toEqual([]);
  });

  it("needs access to the bills as well as to the reports for a report file", async () => {
    await approved(["reports"], "WRITE");
    expect((await csv("admin")).filter((name) => name.includes("-own-"))).toEqual([]);
    await call("admin", "get", `/reports/export.csv?groupId=${group.own}`).expect(403);
    await deny("reader", "expenses");
    await call("reader", "get", "/expenses").expect(403);
    expect(await csv("reader")).toEqual([]);
    await call("reader", "get", `/reports/export.csv?groupId=${group.shared}`).expect(403);
  });

  it("holds a shared private group until the share ends or its owner's account is closed", async () => {
    const id = await share();
    expect((await json("reader")).filter((name) => name.includes("-own-"))).toEqual(all("own"));
    await call("owner", "delete", `/access/private-shares/${id}`).expect((response) => expect(response.status).toBeLessThan(300));
    expect((await json("reader")).filter((name) => name.includes("-own-"))).toEqual([]);

    await share();
    await call("admin", "patch", `/users/${user.owner}/status`, { isActive: false }).expect(200);
    for (const who of ["reader", "admin"] as const) {
      for (const found of [await json(who), await csv(who), await search(who), await forecast(who)]) expect(found.filter((name) => name.includes("-own-"))).toEqual([]);
    }
    await call("owner", "get", "/data/export").expect(401);
    await call("admin", "patch", `/users/${user.owner}/status`, { isActive: true }).expect(200);
    token.owner = (await http().post("/api/v1/auth/login").send({ identifier: "owner", password: PASSWORD }).expect(200)).body.accessToken;
    expect((await json("reader")).filter((name) => name.includes("-own-"))).toEqual([]);
  });

  it("leaves out every kind of record its reader has been refused", async () => {
    const kinds = { loans: "loan", templates: "template", expenses: "bill", groups: "group" };
    for (const [module, kind] of Object.entries(kinds)) {
      const id = await deny("reader", module);
      const rest = [...all("mine"), ...all("shared")].filter((name) => !name.endsWith(`-${kind}`));
      expect(await json("reader"), module).toEqual(rest);
      expect((await search("reader")).filter((name) => name.endsWith(`-${kind}`)), module).toEqual([]);
      if (module === "templates") expect(await forecast("reader")).toEqual([]);
      await call("admin", "delete", `/access/grants/${id}`).expect((response) => expect(response.status).toBeLessThan(300));
    }
    await ctx.prisma.category.create({ data: { householdId, name: "Fx-register-category" } });
    expect(await json("reader")).toContain("Fx-register-category");
    await deny("reader", "registers");
    expect(await json("reader")).not.toContain("Fx-register-category");
    expect(await search("reader")).not.toContain("Fx-register-category");
    await ctx.prisma.category.deleteMany({ where: { name: "Fx-register-category" } });
  });

  it("respects a refusal for one group, of reading, of exporting, or of one field", async () => {
    await deny("reader", "loans", "read", group.shared);
    expect(await json("reader")).toEqual([...all("mine"), ...all("shared").filter((name) => !name.endsWith("-loan"))]);
    await ctx.prisma.accessGrant.deleteMany();
    await deny("reader", "data", "export", group.shared);
    expect(await json("reader")).toEqual(all("mine"));
    await ctx.prisma.accessGrant.deleteMany();
    await deny("reader", "data", "export");
    await call("reader", "get", "/data/export").expect(403);
    await ctx.prisma.accessGrant.deleteMany();
    // Records are never given out with a field missing: where one field is refused, the record is.
    await ctx.prisma.accessGrant.create({ data: { householdId, userId: user.reader, groupId: group.shared!, module: "expenses", action: "read", fieldName: "finalAmountMinor", effect: "DENY", grantedByUserId: user.admin } });
    const bill = await ctx.prisma.expense.findFirstOrThrow({ where: { name: "Fx-shared-bill" } });
    await call("reader", "get", `/expenses/${bill.id}`).expect(403);
    for (const found of [await json("reader"), await csv("reader"), await search("reader"), names((await call("reader", "get", "/expenses").expect(200)).text)]) expect(found).not.toContain("Fx-shared-bill");
  });

  it("asks for a sign-in, is not kept anywhere, and says nothing about what was left out", async () => {
    for (const path of ["/data/export", "/reports/export.csv", "/search?q=Fx-", "/forecast/expenses"]) {
      await http().get(`/api/v1${path}`).expect(401);
      const given = await call("admin", "get", path).expect(200);
      expect(given.headers["cache-control"], path).toContain("no-store");
      for (const hidden of [person.owner, group.own, person.reader, group.mine]) {
        if (path !== "/data/export" || hidden === group.own || hidden === group.mine) expect(given.text, path).not.toContain(hidden);
      }
    }
  });
});
