/**
 * Recovery of an administrator account from the server itself, for when nobody else can start it.
 * It prints a one-time code, valid for 30 minutes, with which the person chooses a new password on
 * the recovery page. No password is given on the command line, where the shell would remember it.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:recover-admin --username <admin> [--disable-totp]
 *
 * With two-factor sign-in on, the page also asks for a two-factor or recovery code. --disable-totp
 * leaves that out and removes two-factor sign-in when the recovery is completed.
 */
import { PrismaClient } from "@prisma/client";
import { deriveAccountStatus } from "../common/username";
import { generateSecureToken, hashPassword } from "../modules/auth/crypto.util";
import { createRecoveryWithCode, recoveryPath } from "../modules/auth/recovery-requests";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const username = args.includes("--username") ? args[args.indexOf("--username") + 1] : undefined;
  if (!username || args.includes("--password")) {
    process.stderr.write("Usage: cli:recover-admin --username <username> [--disable-totp]\nThe person chooses the new password on the recovery page; --password is no longer used.\n");
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const user = await prisma.user.findUnique({
      where: { usernameNorm: username.trim().toLowerCase() },
      include: { participant: true, totpSecret: true, recoveryCodes: { where: { usedAt: null } }, userRoles: { include: { role: true } } },
    });
    if (!user) throw new Error(`User not found: ${username}`);
    if (!user.userRoles.some((ur) => ur.role.key === "admin")) throw new Error(`User ${username} does not hold the administrator role.`);
    if (user.participant.isArchived) throw new Error(`User ${username} belongs to an archived person.`);

    const hasFactor = Boolean(user.totpSecret?.isEnabled) || user.recoveryCodes.length > 0;
    const kind = args.includes("--disable-totp") && hasFactor ? "ALL" as const : "PASSWORD" as const;
    const reactivated = deriveAccountStatus(user) !== "ACTIVE";
    // A closed account opens for the recovery only: its earlier password must not work again.
    const unusable = reactivated ? await hashPassword(generateSecureToken(32)) : undefined;
    const { code } = await prisma.$transaction(async (tx) => {
      if (reactivated) {
        await tx.user.update({ where: { id: user.id }, data: { passwordHash: unusable, passwordMeetsPasswordOnlyPolicy: false, isActive: true, deactivatedAt: null, version: { increment: 1 } } });
      }
      // Whoever can run this can already read the database, so it does not wait.
      const made = await createRecoveryWithCode(tx, { userId: user.id, kind, createdByUserId: null, waited: kind === "ALL" || !hasFactor ? new Date() : null });
      await tx.securityEvent.create({
        data: { householdId: user.participant.householdId, targetUserId: user.id, actorName: "operator-cli", eventType: "ADMIN_CLI_RECOVERY", severity: "HIGH", metadataJson: JSON.stringify({ kind, reactivated }) },
      });
      return made;
    });

    process.stdout.write(
      `Recovery of '${user.username}' started. Open this page on your Kost address within 30 minutes and choose a new password:\n\n  ${recoveryPath(code)}\n\n` +
      (kind === "ALL" ? "Two-factor sign-in is removed when the recovery is completed.\n" : hasFactor ? "The page also asks for a two-factor or recovery code.\n" : "") +
      "Until then nothing has changed. The code works once; clear the terminal afterwards.\n",
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Admin recovery failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
