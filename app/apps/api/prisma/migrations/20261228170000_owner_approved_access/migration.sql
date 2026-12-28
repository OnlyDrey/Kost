-- Private finances are opened only by the person they belong to, or, for somebody who has never had an
-- account, by an administrator with a reason and an end (PD-IPA-17 to PD-IPA-21).
-- False means that the person has had an account or that it is not known. Only a person known never to
-- have had one gets true, so a missing trace closes the exception instead of opening it.
ALTER TABLE "participants" ADD COLUMN "never_had_account" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "temporary_admin_access" ADD COLUMN "duration_minutes" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "temporary_admin_access" ADD COLUMN "ended_reason" TEXT;

-- Known only when the history follows the person from the start, names no account of theirs, and has
-- not been replaced by an older copy of the database.
UPDATE "participants" SET "never_had_account" = true
WHERE NOT EXISTS (SELECT 1 FROM "users" u WHERE u."participant_id" = "participants"."id")
  AND NOT EXISTS (SELECT 1 FROM "invitations" i WHERE i."participant_id" = "participants"."id" AND i."accepted_at" IS NOT NULL)
  AND EXISTS (SELECT 1 FROM "audit_events" a WHERE a."entity_type" = 'participant' AND a."action" = 'CREATE' AND a."entity_id" = "participants"."id")
  AND NOT EXISTS (SELECT 1 FROM "audit_events" a WHERE a."entity_type" = 'user'
    AND instr(coalesce(a."before_json", '') || coalesce(a."after_json", '') || a."metadata_json", "participants"."id") > 0)
  AND NOT EXISTS (SELECT 1 FROM "security_events" s WHERE s."target_user_id" IS NOT NULL AND instr(s."metadata_json", "participants"."id") > 0)
  AND NOT EXISTS (SELECT 1 FROM "security_events" s WHERE s."event_type" = 'BACKUP_RESTORED');

-- Access under the former rule was not approved by the person it concerns, so what is open ends here.
UPDATE "temporary_admin_access" SET "ended_reason" = CASE WHEN "revoked_at" IS NOT NULL THEN 'REVOKED' ELSE 'EXPIRED' END
WHERE "revoked_at" IS NOT NULL OR "expires_at" <= CAST(strftime('%s', 'now') AS INTEGER) * 1000;
INSERT INTO "audit_events" ("id", "household_id", "actor_name", "module", "entity_type", "entity_id", "action", "subject", "metadata_json", "created_at")
SELECT lower(hex(randomblob(16))), "household_id", 'system', 'access', 'temporary_admin_access', "id", 'END', 'Temporary access',
  json_object('targetParticipantId', "target_participant_id", 'because', 'POLICY_CHANGED'), CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "temporary_admin_access" WHERE "ended_reason" IS NULL;
UPDATE "temporary_admin_access" SET "revoked_at" = CAST(strftime('%s', 'now') AS INTEGER) * 1000, "ended_reason" = 'POLICY_CHANGED'
WHERE "ended_reason" IS NULL;
