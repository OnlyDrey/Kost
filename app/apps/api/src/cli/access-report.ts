/**
 * Who can sign in, from where they did, and what access has been given: for reviewing a possible
 * misuse. Opens the database read-only and changes nothing. The output names people and addresses,
 * so it is for the owner alone. It cannot show requests that never reached the API.
 *
 * Usage: pnpm --filter @kost/api cli:access-report --file <sqlitePath> [--since YYYY-MM-DD]
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type Row = Record<string, string | number | null>;

/** Stored as milliseconds; older rows may hold text. */
const millis = (column: string) => `(CASE typeof(${column}) WHEN 'text' THEN CAST(strftime('%s', ${column}) AS INTEGER) * 1000 ELSE ${column} END)`;
const shown = (column: string) => `strftime('%Y-%m-%d %H:%M', ${millis(column)} / 1000, 'unixepoch')`;
// ADMIN_CLI_RECOVERY is not here: it starts a recovery, and the old password works until that is completed.
const NEW_PASSWORD = "('PASSWORD_CHANGED','PASSWORD_RESET_COMPLETED')";

export function accessReport(file: string, since = 0) {
  const db = new DatabaseSync(resolve(file), { readOnly: true });
  const all = (query: string, ...values: number[]) => db.prepare(query).all(...values) as Row[];
  try {
    return {
      accounts: all(`SELECT u.username, u.is_active active,
          (SELECT group_concat(r.key) FROM user_roles x JOIN roles r ON r.id=x.role_id WHERE x.user_id=u.id) roles,
          EXISTS (SELECT 1 FROM totp_secrets t WHERE t.user_id=u.id AND t.is_enabled=1) twoFactor,
          EXISTS (SELECT 1 FROM security_events e WHERE coalesce(e.target_user_id, e.actor_user_id)=u.id AND e.event_type IN ${NEW_PASSWORD} AND ${millis("e.created_at")}>=?) newPassword,
          EXISTS (SELECT 1 FROM security_events e WHERE coalesce(e.target_user_id, e.actor_user_id)=u.id AND e.event_type='TOTP_ENABLED' AND ${millis("e.created_at")}>=?) newTwoFactor,
          (SELECT count(*) FROM sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND ${millis("s.expires_at")}>?) openSessions
        FROM users u ORDER BY u.username`, since, since, Date.now()),
      signIns: all(`SELECT coalesce(u.username, '(unknown)') username, e.event_type event, coalesce(e.ip_address, '') address, count(*) times,
          ${shown("min(e.created_at)")} firstUtc, ${shown("max(e.created_at)")} lastUtc
        FROM security_events e LEFT JOIN users u ON u.id=coalesce(e.target_user_id, e.actor_user_id)
        WHERE (e.event_type LIKE 'LOGIN%' OR e.event_type='RECOVERY_CODE_USED') AND ${millis("e.created_at")}>=?
        GROUP BY 1, 2, 3 ORDER BY max(e.created_at) DESC`, since),
      changes: all(`SELECT ${shown("e.created_at")} timeUtc, e.event_type event, e.actor_name actor, coalesce(u.username, '') affected, coalesce(e.ip_address, '') address
        FROM security_events e LEFT JOIN users u ON u.id=e.target_user_id
        WHERE e.event_type NOT LIKE 'LOG%' AND e.event_type NOT IN ('REAUTH_SUCCESS','RECOVERY_CODE_USED') AND ${millis("e.created_at")}>=? ORDER BY ${millis("e.created_at")} DESC`, since),
      // Revoked and expired ones too: they were in force for a while.
      grants: all(`SELECT u.username recipient, g.effect, g.module, g.action, coalesce(f.name, '') groupName, coalesce(g.object_type, '') object, coalesce(b.username, '') givenBy,
          ${shown("g.created_at")} givenUtc, CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at IS NOT NULL AND ${millis("g.expires_at")}<=? THEN 'expired' ELSE 'active' END state
        FROM access_grants g JOIN users u ON u.id=g.user_id LEFT JOIN users b ON b.id=g.granted_by_user_id LEFT JOIN financial_groups f ON f.id=g.group_id
        ORDER BY ${millis("g.created_at")} DESC`, Date.now()),
      temporaryAccess: all(`SELECT u.username administrator, p.display_name person, t.access_level level, t.write_approval_status approval, t.reason, ${shown("t.created_at")} fromUtc, ${shown("coalesce(t.revoked_at, t.expires_at)")} toUtc
        FROM temporary_admin_access t JOIN users u ON u.id=t.admin_user_id JOIN participants p ON p.id=t.target_participant_id ORDER BY ${millis("t.created_at")} DESC`),
    };
  } finally {
    db.close();
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const value = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const file = value("--file");
  const since = value("--since") ? Date.parse(value("--since")!) : 0;
  if (!file || !existsSync(resolve(file)) || Number.isNaN(since)) {
    process.stderr.write("Usage: cli:access-report --file <existing sqlitePath> [--since YYYY-MM-DD]\n");
    process.exit(1);
  }
  for (const [name, rows] of Object.entries(accessReport(file, since))) {
    process.stdout.write(`\n${name} (${rows.length})\n`);
    if (rows.length) console.table(rows);
  }
}

if (require.main === module) main();
