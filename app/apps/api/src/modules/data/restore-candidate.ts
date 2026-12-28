import { Prisma, PrismaClient, type AuthThrottle } from "@prisma/client";

/**
 * Makes a staged copy safe before it can become the live database, so that an
 * interruption never exposes restored sessions or setup credentials.
 */
export async function prepareRestoreCandidate(
  file: string,
  options: {
    keepSessionId?: string;
    /** The installation's current choice; restoring old data does not change it. */
    backupEncryptionEnabled?: boolean;
    /** Waits after failed sign-ins that are in force now. Restoring old data must not lift them. */
    throttles?: AuthThrottle[];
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
        where: { revokedAt: null, ...(options.keepSessionId ? { id: { not: options.keepSessionId } } : {}) },
        data: { revokedAt: now },
      });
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
