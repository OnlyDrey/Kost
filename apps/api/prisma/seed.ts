/**
 * Deterministic synthetic development seed (fictional Solberg household).
 * Refuses to run in NODE_ENV=production.
 */
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/modules/auth/crypto.util";
import { BUILT_IN_ROLES } from "../src/modules/authorization/authorization.service";

async function main(): Promise<void> {
  if (process.env["NODE_ENV"] === "production") {
    throw new Error("Refusing to run development seed in production environment.");
  }

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const existing = await prisma.household.findFirst();
    if (existing) {
      process.stdout.write("Database already seeded / initialized; skipping.\n");
      return;
    }

    const adminHash = await hashPassword("DevAdminPass!2026");
    const memberHash = await hashPassword("DevMemberPass!2026");

    await prisma.$transaction(async (tx) => {
      const household = await tx.household.create({
        data: { name: "Solberg Husholdning (Dev Seed)" },
      });
      await tx.householdSettings.create({
        data: {
          householdId: household.id,
          currencySymbol: "kr",
          timeZone: "Europe/Oslo",
          defaultLanguage: "nb",
          setupCompletedAt: new Date(),
        },
      });

      const roleIds = new Map<string, string>();
      for (const r of BUILT_IN_ROLES) {
        const created = await tx.role.create({
          data: {
            householdId: household.id,
            key: r.key,
            name: r.name,
            description: r.description,
            isSystem: true,
            grants: {
              create: r.grants.map((g) => ({
                module: g.module,
                action: g.action,
                scopeType: g.scopeType,
                effect: g.effect ?? "ALLOW",
              })),
            },
          },
        });
        roleIds.set(r.key, created.id);
      }

      const emmaP = await tx.participant.create({
        data: { householdId: household.id, displayName: "Emma Solberg" },
      });
      const jonP = await tx.participant.create({
        data: { householdId: household.id, displayName: "Jon Solberg" },
      });
      await tx.participant.create({
        data: { householdId: household.id, displayName: "Nora Solberg" },
      });

      const emmaU = await tx.user.create({
        data: {
          participantId: emmaP.id,
          username: "emma",
          usernameNorm: "emma",
          email: "emma@example.test",
          emailNorm: "emma@example.test",
          passwordHash: adminHash,
        },
      });
      const jonU = await tx.user.create({
        data: {
          participantId: jonP.id,
          username: "jon",
          usernameNorm: "jon",
          email: "jon@example.test",
          emailNorm: "jon@example.test",
          passwordHash: memberHash,
        },
      });

      await tx.userPreferences.createMany({
        data: [{ userId: emmaU.id }, { userId: jonU.id }],
      });
      await tx.userRole.createMany({
        data: [
          { userId: emmaU.id, roleId: roleIds.get("admin")!, assignedByUserId: emmaU.id },
          { userId: jonU.id, roleId: roleIds.get("member")!, assignedByUserId: emmaU.id },
        ],
      });

      const incomeRule = await tx.allocationRule.create({
        data: {
          householdId: household.id,
          name: "Inntektsbasert",
          scopeType: "GENERAL",
          versions: {
            create: {
              versionNumber: 1,
              effectiveFrom: "2026-01-01",
              method: "INCOME",
              createdByUserId: emmaU.id,
              createdByName: "Emma Solberg",
            },
          },
        },
      });

      await tx.financialGroup.create({
        data: {
          householdId: household.id,
          name: "Husholdning",
          type: "SHARED",
          defaultAllocationRuleId: incomeRule.id,
          memberships: {
            create: [
              { participantId: emmaP.id, role: "MANAGER", status: "ACTIVE", displayNameSnapshot: "Emma Solberg", validFrom: "2026-01-01" },
              { participantId: jonP.id, role: "MEMBER", status: "ACTIVE", displayNameSnapshot: "Jon Solberg", validFrom: "2026-01-01" },
            ],
          },
        },
      });

      await tx.salaryProfile.create({
        data: {
          householdId: household.id,
          participantId: emmaP.id,
          employerName: "Nordhavn Tech AS",
          versions: {
            create: {
              validFrom: "2026-01-01",
              inputBasis: "ANNUAL",
              inputAmountMinor: 72000000n,
              grossAnnualMinor: 72000000n,
              taxPercentBps: 3100,
              createdByUserId: emmaU.id,
              createdByName: "Emma Solberg",
            },
          },
        },
      });
      await tx.salaryProfile.create({
        data: {
          householdId: household.id,
          participantId: jonP.id,
          employerName: "Fjord Design AS",
          versions: {
            create: {
              validFrom: "2026-01-01",
              inputBasis: "ANNUAL",
              inputAmountMinor: 58000000n,
              grossAnnualMinor: 58000000n,
              taxPercentBps: 2800,
              createdByUserId: jonU.id,
              createdByName: "Jon Solberg",
            },
          },
        },
      });

      await tx.period.create({
        data: {
          householdId: household.id,
          periodKey: "2026-12",
          status: "OPEN",
          openedByUserId: emmaU.id,
        },
      });
    });

    process.stdout.write("Development seed completed (fictional accounts: emma / jon).\n");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
