import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

/** SEC-05-21: period history must not reveal another person's private group. */
describe("private groups in period history", () => {
  let ctx: TestContext;
  const who = { admin: { token: "", privateGroup: "" }, member: { token: "", privateGroup: "" } };

  const http = () => request(ctx.app.getHttpServer());
  const as = (name: keyof typeof who) => ({ Authorization: `Bearer ${who[name].token}` });
  const privateGroupOf = async (name: keyof typeof who, participantId: string) => {
    const groups = await http().get("/api/v1/groups").set(as(name)).expect(200);
    return groups.body.items.find((g: { type: string; ownerParticipantId: string }) =>
      g.type === "PRIVATE" && g.ownerParticipantId === participantId).id as string;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Synthetic Household", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-11",
    }).expect(201);
    who.admin.token = init.body.accessToken;
    const member = await http().post("/api/v1/users").set(as("admin")).send({
      displayName: "Member Two", username: "membertwo", roleKeyOrId: "member",
    }).expect(201);
    await activateAccount(ctx, member, "MemberPassword!2026");
    const login = await http().post("/api/v1/auth/login")
      .send({ identifier: "membertwo", password: "MemberPassword!2026" }).expect(200);
    who.member.token = login.body.accessToken;
    who.member.privateGroup = await privateGroupOf("member", member.body.participantId);
    who.admin.privateGroup = await privateGroupOf("admin", init.body.user.participantId);
    for (const [name, label] of [["admin", "Admin private bill"], ["member", "Member private bill"]] as const) {
      const created = await http().post("/api/v1/expenses").set(as(name)).send({
        name: label, groupId: who[name].privateGroup, dueDate: "2026-11-10",
        finalAmountMinor: "12345",
      });
      expect(created.body, JSON.stringify(created.body)).toHaveProperty("id");
    }
  });
  afterAll(async () => { await ctx?.cleanup(); });

  const otherOf = (name: keyof typeof who) => (name === "admin" ? "member" : "admin");
  const expectOnlyOwn = (name: keyof typeof who, body: unknown) => {
    const text = JSON.stringify(body);
    const other = otherOf(name);
    expect(text).not.toContain(who[other].privateGroup);
    expect(text.toLowerCase()).not.toContain(`${other} private bill`);
  };

  it("keeps a member's private records out of everything an administrator can read", async () => {
    const group = who.member.privateGroup;
    const participant = (await ctx.prisma.financialGroup.findUniqueOrThrow({ where: { id: group } })).ownerParticipantId!;
    const marker = "Zzmember";
    const expense = await ctx.prisma.expense.findFirstOrThrow({ where: { name: "Member private bill" } });
    const posts: Array<[string, object]> = [
      [`expenses/${expense.id}/payments`, { amountMinor: "100", paymentDate: "2026-11-11", notes: `${marker} payment` }],
      ["recurring-templates", { name: `${marker} template`, groupId: group, recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 5, startDate: "2026-11-01", amountMinor: "500" }],
      ["subscriptions", { name: `${marker} subscription`, groupId: group, amountMinor: "600", startDate: "2026-11-01" }],
      ["loans", { name: `${marker} loan`, loanType: "CONSUMER", repaymentModel: "ANNUITY", groupId: group, originalPrincipalMinor: "100000", nominalRateBps: 500, startDate: "2026-11-01", remainingMonths: 12 }],
      ["private-loans", { name: `${marker} private loan`, direction: "BORROWED", counterpartyName: `${marker} friend`, initialPrincipalMinor: "700", loanDate: "2026-11-02" }],
      ["credit-cards", { name: `${marker} card`, creditLimitMinor: "800" }],
      [`salaries/${participant}/versions`, { validFrom: "2026-11-01", inputBasis: "MONTHLY", inputAmountMinor: "998877", taxPercentBps: 3000, reason: `${marker} salary` }],
    ];
    for (const [path, body] of posts) {
      const created = await http().post(`/api/v1/${path}`).set(as("member")).send(body);
      expect(created.status, `${path} ${JSON.stringify(created.body)}`).toBeLessThan(300);
    }

    const reads = [
      "allocation-rules", "audit", "contributions", "credit-cards", "dashboard", "data/export", "expenses",
      "forecast/debt", "forecast/expenses?months=3&startPeriod=2026-11", "groups", "invitations", "jobs", "loans",
      "notifications?unreadOnly=false", "participants", "periods", "periods/active", "periods/2026-11",
      "periods/2026-11/close-checklist", "private-loans?direction=BORROWED", "recurring-templates",
      "repayment-plans", "reports/export.csv", "reports/saved", "reports/summary", "search?q=Zz", "security-events",
      "settlements", "subscriptions", "system/status", "users",
    ];
    const leaks: string[] = [];
    for (const path of reads) {
      const response = await http().get(`/api/v1/${path}`).set(as("admin"));
      expect.soft(response.status, path).toBe(200);
      const text = `${response.text ?? ""}${JSON.stringify(response.body)}`;
      for (const secret of [marker, "Member private bill", "998877"]) {
        if (text.includes(secret)) leaks.push(`${path}: ${secret}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("reports others' unresolved items without naming them, and still requires acknowledgement", async () => {
    for (const name of ["admin", "member"] as const) {
      const checklist = await http().get("/api/v1/periods/2026-11/close-checklist").set(as(name)).expect(200);
      expectOnlyOwn(name, checklist.body);
      expect(checklist.body.warnings.some((w: { code: string }) => w.code === "RESTRICTED_GROUP_ITEMS")).toBe(true);
      expect(checklist.body.warningCount).toBe(checklist.body.warnings.length);
    }
    await http().post("/api/v1/periods/2026-11/close").set(as("admin")).send({}).expect(409);
  });

  it("filters the close response, history and corrections per reader while keeping the full record", async () => {
    const checklist = await http().get("/api/v1/periods/2026-11/close-checklist").set(as("admin")).expect(200);
    const closed = await http().post("/api/v1/periods/2026-11/close").set(as("admin"))
      .send({ acknowledgeWarnings: true, checklistVersion: checklist.body.checklistVersion }).expect(200);
    expectOnlyOwn("admin", closed.body);

    await http().post("/api/v1/periods/open").set(as("admin")).send({ periodKey: "2026-12" }).expect(201);
    const expense = await ctx.prisma.expense.findFirstOrThrow({ where: { name: "Member private bill" } });
    await http().post("/api/v1/periods/2026-11/corrections").set(as("member")).send({
      referenceType: "EXPENSE", referenceId: expense.id, deltaMinor: "-100",
      description: "Member private bill adjusted", reason: "Synthetic credit",
    }).expect(201);

    for (const name of ["admin", "member"] as const) {
      for (const key of ["2026-11", "2026-12"]) {
        const detail = await http().get(`/api/v1/periods/${key}`).set(as(name)).expect(200);
        expectOnlyOwn(name, detail.body);
      }
      const own = await http().get("/api/v1/periods/2026-11").set(as(name)).expect(200);
      expect(JSON.parse(own.body.revisions[0].snapshotJson).groups).toHaveProperty(who[name].privateGroup);
    }
    const adminList = await http().get("/api/v1/periods").set(as("admin")).expect(200);
    const november = adminList.body.items.find((p: { periodKey: string }) => p.periodKey === "2026-11");
    expect(november._count).toMatchObject({ expenses: 1, sourceCorrections: 0 });

    const stored = await ctx.prisma.periodRevision.findFirstOrThrow();
    expect(stored.snapshotJson).toContain(who.member.privateGroup);
    expect(stored.warningsJson).toContain("Member private bill");
  });
});
