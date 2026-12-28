import { describe, it, expect, vi } from "vitest";
import type { AuthContext } from "../../common/decorators";
import type { PrismaService } from "../../prisma/prisma.service";
import type { SecurityEventsService } from "../security/security-events.service";
import { AuthorizationService } from "./authorization.service";

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    userId: "u1",
    participantId: "p1",
    householdId: "h1",
    username: "emma",
    displayName: "Emma",
    sessionId: "s1",
    roleKeys: ["member"],
    isAdmin: false,
    reauthenticatedAt: new Date(),
    isActiveUser: true,
    ...overrides,
  };
}

function makeService(prismaStub: Record<string, unknown>) {
  const securityEvents = { record: vi.fn().mockResolvedValue(undefined) } as unknown as SecurityEventsService;
  return {
    service: new AuthorizationService({ current: () => prismaStub } as unknown as PrismaService, securityEvents),
    securityEvents,
  };
}

describe("QA-06 AuthorizationService Branch & Guard Unit Verification", () => {
  it("evaluates role DENY precedence, grant DENY precedence, private share object/group/wildcard, and scoped temp admin branches", async () => {
    const prisma: Record<string, unknown> = {
      userRole: {
        findMany: vi.fn().mockResolvedValue([
          {
            role: {
              id: "r1",
              key: "custom",
              name: "Custom",
              grants: [
                { module: "expenses", action: "write", effect: "ALLOW", fieldName: null },
                { module: "expenses", action: "write", effect: "DENY", fieldName: "amount" },
              ],
            },
          },
        ]),
      },
      accessGrant: { findMany: vi.fn().mockResolvedValue([]) },
      temporaryAdminAccess: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const { service } = makeService(prisma);

    // Role DENY wins on matching field
    expect(
      await service.hasPermission(makeAuth(), {
        module: "expenses",
        action: "write",
        fieldName: "amount",
      }),
    ).toBe(false);

    // Non-matching field allowed by role ALLOW
    expect(
      await service.hasPermission(makeAuth(), {
        module: "expenses",
        action: "write",
        fieldName: "notes",
      }),
    ).toBe(true);

    // Explicit grant DENY wins even when role ALLOWs
    (prisma["accessGrant"] as { findMany: ReturnType<typeof vi.fn> }).findMany.mockResolvedValueOnce([
      {
        module: "expenses",
        action: "write",
        effect: "DENY",
        groupId: "g1",
        objectId: null,
        fieldName: null,
      },
    ]);
    expect(
      await service.hasPermission(makeAuth(), {
        module: "expenses",
        action: "write",
        groupId: "g1",
      }),
    ).toBe(false);

    // A temporary access whose areas cannot be read covers nothing; writing needs the owner's own approval.
    const owned = {
      targetParticipantId: "p2", approvalStatus: "APPROVED", approvedByUserId: "u2", revokedAt: null, endedReason: null, expiresAt: new Date(Date.now() + 60_000),
      targetParticipant: { neverHadAccount: false, isArchived: false, user: { id: "u2", isActive: true, deactivatedAt: null } },
    };
    (prisma["temporaryAdminAccess"] as { findMany: ReturnType<typeof vi.fn> }).findMany.mockResolvedValue([
      {
        ...owned,
        accessLevel: "READ",
        scopeModulesJson: "not-valid-json",
      },
      {
        ...owned,
        accessLevel: "WRITE",
        scopeModulesJson: '["salaries"]',
      },
      { ...owned, approvedByUserId: "another-admin", accessLevel: "WRITE", scopeModulesJson: '["loans"]' },
    ]);
    expect(await service.hasActiveTempAdminAccess("admin1", "p2", "salaries", "read")).toBe(true);
    expect(await service.hasActiveTempAdminAccess("admin1", "p2", "loans", "write")).toBe(false);
    expect(await service.hasActiveTempAdminAccess("admin1", "p2", "expenses", "read")).toBe(false);
    expect(await service.hasActiveTempAdminAccess("admin1", "p2", "salaries", "write")).toBe(true);

    const targetsWrite = await service.getActiveTempAdminTargetIds("admin1", "salaries", "write");
    expect(targetsWrite).toEqual(["p2"]);
    const targetsWrongMod = await service.getActiveTempAdminTargetIds("admin1", "loans", "write");
    expect(targetsWrongMod).toEqual([]);
  });

  it("handles group access 404/403, participant private 404, former memberships, and getEffectivePermissions", async () => {
    const prisma: Record<string, unknown> = {
      financialGroup: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([
          { id: "g-priv-own", type: "PRIVATE", ownerParticipantId: "p1" },
          { id: "g-priv-other", type: "PRIVATE", ownerParticipantId: "p2", ownerParticipant: { user: { id: "u2", isActive: true } } },
          { id: "g-priv-taken", type: "PRIVATE", ownerParticipantId: "p2", ownerParticipant: { user: { id: "u2", isActive: true } } },
          { id: "g-shared-denied", type: "SHARED", ownerParticipantId: null },
          { id: "g-shared-ok", type: "SHARED", ownerParticipantId: null },
        ]),
      },
      groupMembership: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ groupId: "g-shared-ok", role: "MEMBER" }])
          .mockResolvedValueOnce([
            { groupId: "g-former", validFrom: "2026-01-01", validTo: "2026-06-30" },
          ])
          .mockResolvedValueOnce([{ groupId: "g-shared-ok", group: { id: "g-shared-ok", name: "Shared", type: "SHARED" } }]),
      },
      accessGrant: {
        findMany: vi.fn().mockResolvedValue([
          { effect: "DENY", groupId: "g-shared-denied", module: "*", action: "*" },
          { effect: "ALLOW", groupId: "g-priv-other", module: "expenses", action: "read", grantedByUserId: "u2" },
          // Not made by the owner, so it opens nothing.
          { effect: "ALLOW", groupId: "g-priv-taken", module: "expenses", action: "read", grantedByUserId: "u1" },
        ]),
      },
      temporaryAdminAccess: { findMany: vi.fn().mockResolvedValue([]) },
      participant: { findUnique: vi.fn().mockResolvedValue(null) },
      userRole: {
        findMany: vi.fn().mockResolvedValue([
          { role: { id: "r1", key: "member", name: "Member", grants: [{ module: "*", action: "*", effect: "ALLOW" }] } },
        ]),
      },
      user: { findUnique: vi.fn().mockResolvedValue({ participantId: "p1" }) },
    };

    const { service, securityEvents } = makeService(prisma);

    // 404 when group missing
    await expect(service.assertGroupAccess(makeAuth(), "missing", "expenses", "read")).rejects.toThrow(
      /not found/i,
    );

    // 404 when participant missing
    await expect(
      service.assertParticipantPrivateAccess(makeAuth(), "missing-p", "salaries", "read"),
    ).rejects.toThrow(/not found/i);

    // getAccessibleGroupIds honors DENY, own private, explicit private share, active shared
    const accessible = await service.getAccessibleGroupIds(makeAuth(), "expenses", "read");
    expect(accessible.sort()).toEqual(["g-priv-other", "g-priv-own", "g-shared-ok"]);

    // Former group memberships map
    const former = await service.getFormerGroupMemberships("p1");
    expect(former.get("g-former")).toEqual({ validFrom: "2026-01-01", validTo: "2026-06-30" });

    // getEffectivePermissions returns structured payload (both when user exists and when user is null)
    const eff = await service.getEffectivePermissions("u1", "h1");
    expect(eff.roles).toHaveLength(1);
    expect(eff.directGrants).toHaveLength(3);
    expect(eff.groupMemberships).toHaveLength(1);

    (prisma["user"] as { findUnique: ReturnType<typeof vi.fn> }).findUnique.mockResolvedValueOnce(null);
    const effNoUser = await service.getEffectivePermissions("u-none", "h1");
    expect(effNoUser.groupMemberships).toEqual([]);

    // assertGroupAccess logs ACCESS_DENIED and throws 403 when user has role permission but is not in group scope
    (prisma["financialGroup"] as { findUnique: ReturnType<typeof vi.fn> }).findUnique.mockResolvedValueOnce({
      id: "g-unassigned",
      type: "SHARED",
      ownerParticipantId: null,
      householdId: "h1",
    });
    (prisma["groupMembership"] as { findMany: ReturnType<typeof vi.fn> }).findMany.mockResolvedValueOnce([]);
    await expect(service.assertGroupAccess(makeAuth(), "g-unassigned", "expenses", "read")).rejects.toThrow(
      /do not have access/i,
    );
    expect((securityEvents.record as ReturnType<typeof vi.fn>)).toHaveBeenCalled();
  });
});
