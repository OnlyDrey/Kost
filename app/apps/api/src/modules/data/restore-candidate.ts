import { HttpStatus } from "@nestjs/common";
import { Prisma, PrismaClient, type AuthThrottle, type Session } from "@prisma/client";
import { DomainException } from "../../common/errors";
import { deriveAccountStatus } from "../../common/username";

/** The accounts of the running installation, for a restore that somebody starts in the application. */
export interface LiveAccounts {
  users: Array<Prisma.UserGetPayload<{ include: { totpSecret: true; recoveryCodes: true } }>>;
  restoredByUserId: string;
  /** The session that starts the restore. It goes on afterwards, as it is now and not as the file has it. */
  session: Session | null;
}

/**
 * Whoever restores a file may have changed it. Passwords, two-factor secrets and recovery codes are
 * therefore those of the running installation, so that no file opens somebody else's account
 * (PD-IPA-15). An account cannot be left out of the file either: it could then be made anew.
 */
async function keepLiveAccounts(db: Prisma.TransactionClient, live: LiveAccounts): Promise<void> {
  for (const user of live.users) {
    if (deriveAccountStatus(user) === "PENDING_ACTIVATION") continue; // Nobody has used it yet.
    const restored = await db.user.findUnique({ where: { id: user.id }, select: { participantId: true } });
    // A new installation, made to restore into, has only the account of the person who set it up.
    if (!restored && user.id === live.restoredByUserId) continue;
    if (restored?.participantId !== user.participantId) {
      throw new DomainException(HttpStatus.CONFLICT, "RESTORE_ACCOUNTS_DIFFER", "The backup lacks an account that is in use. Restore it with the server command.");
    }
    const { passwordHash, passwordMeetsPasswordOnlyPolicy, isActive, deactivatedAt, version } = user;
    await db.user.update({ where: { id: user.id }, data: { passwordHash, passwordMeetsPasswordOnlyPolicy, isActive, deactivatedAt, version } });
    await db.totpSecret.deleteMany({ where: { userId: user.id } });
    if (user.totpSecret) await db.totpSecret.create({ data: user.totpSecret });
    await db.recoveryCode.deleteMany({ where: { userId: user.id } });
    await db.recoveryCode.createMany({ data: user.recoveryCodes });
  }
  const administrators = await db.user.count({ where: { isActive: true, participant: { isArchived: false }, userRoles: { some: { role: { key: "admin" } } } } });
  if (!administrators) throw new DomainException(HttpStatus.CONFLICT, "RESTORE_WITHOUT_ADMIN", "No administrator could sign in after this restore.");
  if (live.session) {
    await db.session.deleteMany({ where: { id: live.session.id } });
    if (await db.user.count({ where: { id: live.session.userId } })) await db.session.create({ data: live.session });
  }
}

/**
 * Makes a staged copy safe before it can become the live database, so that an
 * interruption never exposes restored sessions or setup credentials.
 */
export async function prepareRestoreCandidate(
  file: string,
  options: {
    /** Given by the application. The server command takes the accounts as they are in the file. */
    accounts?: LiveAccounts;
    /** The installation's current choice; restoring old data does not change it. */
    backupEncryptionEnabled?: boolean;
    /** Waits after failed sign-ins that are in force now. Restoring old data must not lift them. */
    throttles?: AuthThrottle[];
    /**
     * The people the running installation knows never to have had an account. A backup cannot say what
     * has happened since it was made, so for everybody else that knowledge is dropped (PD-IPA-21).
     */
    neverHadAccount?: string[];
    record?: (db: Prisma.TransactionClient) => Promise<void>;
  } = {},
): Promise<void> {
  const prisma = new PrismaClient({
    datasources: { db: { url: `file:${file.replace(/\\/g, "/")}?connection_limit=1` } },
  });
  try {
    // A rollback journal leaves no sidecar files behind for the rename to miss.
    await prisma.$queryRawUnsafe("PRAGMA journal_mode=DELETE");
    const now = new Date();
    await prisma.$transaction(async (db) => {
      await db.session.updateMany({
        where: { revokedAt: null },
        data: { revokedAt: now },
      });
      await db.passwordResetToken.updateMany({
        where: { usedAt: null, purpose: { not: "ACTIVATION" } },
        data: { usedAt: now, outcome: "SUPERSEDED" },
      });
      if (options.accounts) await keepLiveAccounts(db, options.accounts);
      // What somebody approved before the backup may have been withdrawn since.
      await db.temporaryAdminAccess.updateMany({ where: { revokedAt: null, endedReason: null }, data: { revokedAt: now, endedReason: "RESTORED" } });
      await db.participant.updateMany({ where: { id: { notIn: options.neverHadAccount ?? [] } }, data: { neverHadAccount: false } });
      await db.setupActivationCode.updateMany({
        where: { consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      await db.setupSession.updateMany({ where: { revokedAt: null }, data: { revokedAt: now } });
      await db.householdSettings.updateMany({
        data: {
          maintenanceMode: false,
          ...(options.backupEncryptionEnabled === undefined ? {} : { backupEncryptionEnabled: options.backupEncryptionEnabled }),
        },
      });
      if (options.throttles) {
        await db.authThrottle.deleteMany({});
        for (const data of options.throttles) await db.authThrottle.create({ data });
      }
      await options.record?.(db);
    });
  } finally {
    await prisma.$disconnect();
  }
}
