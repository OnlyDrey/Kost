/**
 * Operator CLI tool for recovering an administrator account when locked out or 2FA device is lost.
 * Requires direct container/host filesystem access (no external email/SaaS required, FR-002 / NFR-03).
 *
 * Usage:
 *   pnpm --filter @kost/api cli:recover-admin --username <admin> --password <newPassword> [--disable-totp]
 */
import { PrismaClient } from "@prisma/client";
import {
  hashPassword,
  meetsPasswordOnlyPolicy,
  validatePasswordStrength,
} from "../modules/auth/crypto.util";
import { accountThrottleKeys } from "../modules/auth/sign-in-throttle";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const username = getArg("--username");
  const password = getArg("--password");
  const disableTotp = args.includes("--disable-totp");

  if (!username || !password) {
    process.stderr.write(
      "Usage: cli:recover-admin --username <username> --password <newPassword> [--disable-totp]\n",
    );
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const policy = await prisma.authSecurityPolicy.findUnique({ where: { id: "default" } });
    const minPasswordOnlyLength = policy?.minPasswordOnlyLength ?? 15;
    const minPasswordWithTotpLength = policy?.minPasswordWithTotpLength ?? 8;

    const user = await prisma.user.findUnique({
      where: { usernameNorm: username.trim().toLowerCase() },
      include: {
        participant: true,
        totpSecret: true,
        userRoles: { include: { role: true } },
      },
    });
    if (!user) {
      throw new Error(`User not found: ${username}`);
    }
    const isAdmin = user.userRoles.some((ur) => ur.role.key === "admin");
    if (!isAdmin) {
      throw new Error(`User ${username} does not hold the administrator role.`);
    }

    const willHaveTotp = Boolean(user.totpSecret?.isEnabled) && !disableTotp;
    validatePasswordStrength(password, {
      totpEnabled: willHaveTotp,
      minPasswordOnlyLength,
      minPasswordWithTotpLength,
    });

    const passwordHash = await hashPassword(password);
    const meetsPwOnly = meetsPasswordOnlyPolicy(password, minPasswordOnlyLength);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordMeetsPasswordOnlyPolicy: meetsPwOnly,
          isActive: true,
          deactivatedAt: null,
          version: { increment: 1 },
        },
      });
      await tx.authThrottle.deleteMany({ where: { key: { in: accountThrottleKeys(user.id) } } });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (disableTotp) {
        await tx.totpSecret.deleteMany({ where: { userId: user.id } });
        await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
      }
      await tx.securityEvent.create({
        data: {
          householdId: user.participant.householdId,
          targetUserId: user.id,
          actorName: "operator-cli",
          eventType: "ADMIN_CLI_RECOVERY",
          severity: "HIGH",
          metadataJson: JSON.stringify({ disableTotp }),
        },
      });
    });

    process.stdout.write(
      `Admin account '${user.username}' recovered successfully. Existing sessions revoked.${disableTotp ? " TOTP disabled." : ""}\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Admin recovery failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
