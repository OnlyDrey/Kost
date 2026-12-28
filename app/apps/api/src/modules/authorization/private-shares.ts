import type { AccessGrant, Prisma } from "@prisma/client";

/** What this account has opened of its owner's private finances: single records, and areas of the owner's private groups. */
const givenBy = (ownerUserId: string) => ({
  grantedByUserId: ownerUserId, effect: "ALLOW", revokedAt: null,
  OR: [{ objectType: { not: null } }, { group: { type: "PRIVATE", ownerParticipant: { user: { id: ownerUserId } } } }],
}) satisfies Prisma.AccessGrantWhereInput;

/**
 * Ends every private share an account has given, and the requests that only its owner could answer.
 * They stay in the history and never come back: whoever gets the account back decides anew (B6).
 * What was granted in shared groups is not the owner's private data and is left alone. Returns the
 * shares that ended. Runs in the caller's transaction.
 */
export async function endPrivateShares(db: Prisma.TransactionClient, ownerUserId: string): Promise<AccessGrant[]> {
  const shares = await db.accessGrant.findMany({ where: givenBy(ownerUserId) });
  await db.accessGrant.updateMany({ where: { id: { in: shares.map((share) => share.id) } }, data: { revokedAt: new Date() } });
  await db.accessRequest.updateMany({
    where: { status: "PENDING", group: { type: "PRIVATE", ownerParticipant: { user: { id: ownerUserId } } } }, data: { status: "CANCELLED" },
  });
  return shares;
}
