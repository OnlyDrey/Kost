import type { Prisma } from "@prisma/client";
import { endPrivateShares } from "../authorization/private-shares";

/** The name under which the database being replaced is open beside the restored copy. */
export const INSTALLED = "installed";
type Db = Prisma.TransactionClient;

const PRIVATE_SHARE = "(g.object_type IS NOT NULL OR g.group_id IN (SELECT id FROM financial_groups WHERE type = 'PRIVATE'))";
const isHere = (table: string, id: string) => `EXISTS (SELECT 1 FROM main.${table} x WHERE x.id = ${id})`;

/** Rows of the installation being replaced, over those of the file. Both have the same schema; that is proven before. */
async function bring(db: Db, how: "REPLACE" | "IGNORE", table: string, where: string): Promise<void> {
  const columns = (await db.$queryRawUnsafe<Array<{ name: string }>>(`SELECT name FROM pragma_table_info('${table}')`)).map(({ name }) => `"${name}"`).join(", ");
  await db.$executeRawUnsafe(`INSERT OR ${how} INTO main.${table} (${columns}) SELECT ${columns} FROM ${INSTALLED}.${table} r WHERE ${where}`);
}
const idsOf = async (db: Db, query: string) => (await db.$queryRawUnsafe<Array<{ id: string }>>(query)).map((row) => row.id);

/**
 * Who may see what is decided by the installation as it is now, never by a backup: an older one does
 * not know what has been withdrawn since (B5, B6). Reads the installed database itself, which no
 * uploaded file can replace.
 *
 * - `application`: roles, grants, memberships of shared groups and the history of access are those of
 *   now. A grant or an account that only the file knows is closed.
 * - `operator` (the server command): accounts and ordinary grants are those of the file.
 *
 * In both, a private share stays open only when it is open now and its owner's account is in use.
 */
export async function keepAccessRights(db: Db, options: { by: "application" | "operator"; hasInstalled: boolean; now: Date }): Promise<void> {
  const { now } = options;
  // A new installation, made to restore into, knows nothing about the household in the file.
  const isSame = options.hasInstalled && (await idsOf(db, `SELECT m.id FROM main.households m JOIN ${INSTALLED}.households i ON i.id = m.id`)).length > 0;
  const isKept = isSame && options.by === "application";
  if (isKept) {
    await bring(db, "IGNORE", "roles", isHere("households", "r.household_id"));
    await bring(db, "IGNORE", "role_grants", isHere("roles", "r.role_id"));
    await db.$executeRawUnsafe(`DELETE FROM main.user_roles WHERE user_id IN (SELECT id FROM ${INSTALLED}.users)`);
    await bring(db, "IGNORE", "user_roles", `${isHere("users", "r.user_id")} AND ${isHere("roles", "r.role_id")}`);
    await db.$executeRawUnsafe(`UPDATE main.participants SET designated_role_key = (SELECT p.designated_role_key FROM ${INSTALLED}.participants p WHERE p.id = main.participants.id)
      WHERE id IN (SELECT participant_id FROM ${INSTALLED}.users)`);
    await bring(db, "REPLACE", "group_memberships", `${isHere("financial_groups", "r.group_id")} AND ${isHere("participants", "r.participant_id")}`);
    await bring(db, "REPLACE", "access_grants", `${isHere("users", "r.user_id")} AND ${isHere("households", "r.household_id")} AND (r.group_id IS NULL OR ${isHere("financial_groups", "r.group_id")})`);
    await bring(db, "REPLACE", "temporary_admin_access", `${isHere("users", "r.admin_user_id")} AND ${isHere("participants", "r.target_participant_id")}`);
    // Otherwise a restore would be a way to remove the traces of an access.
    await bring(db, "IGNORE", "security_events", `r.household_id IS NULL OR ${isHere("households", "r.household_id")}`);
    await bring(db, "IGNORE", "audit_events", `r.module IN ('access', 'users') AND ${isHere("households", "r.household_id")}`);
    const strangers = await idsOf(db, `SELECT u.id FROM main.users u WHERE u.is_active = 1 AND u.id NOT IN (SELECT id FROM ${INSTALLED}.users)`);
    await db.user.updateMany({ where: { id: { in: strangers } }, data: { isActive: false, deactivatedAt: now, version: { increment: 1 } } });
  }
  const openNow = isSame ? `AND g.id NOT IN (SELECT id FROM ${INSTALLED}.access_grants WHERE revoked_at IS NULL)` : "";
  const unknown = await idsOf(db, `SELECT g.id FROM main.access_grants g WHERE g.revoked_at IS NULL AND g.effect = 'ALLOW' ${isKept ? "" : `AND ${PRIVATE_SHARE}`} ${openNow}`);
  await db.accessGrant.updateMany({ where: { id: { in: unknown } }, data: { revokedAt: now } });
  for (const { id } of await db.user.findMany({ where: { isActive: false }, select: { id: true } })) await endPrivateShares(db, id);
  // Somebody may have answered them since. Whoever still needs it asks again.
  await db.accessRequest.updateMany({ where: { status: "PENDING" }, data: { status: "CANCELLED" } });
}
