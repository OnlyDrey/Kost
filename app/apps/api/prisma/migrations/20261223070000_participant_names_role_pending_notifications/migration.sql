-- Additive migration: segregated participant names, designated role for pre-account members/participants,
-- and pending notifications delivered upon account creation/invitation acceptance.

ALTER TABLE "participants" ADD COLUMN "first_name" TEXT NOT NULL DEFAULT '';
ALTER TABLE "participants" ADD COLUMN "middle_name" TEXT NOT NULL DEFAULT '';
ALTER TABLE "participants" ADD COLUMN "last_name" TEXT NOT NULL DEFAULT '';
ALTER TABLE "participants" ADD COLUMN "designated_role_key" TEXT NOT NULL DEFAULT 'participant';

-- Backfill first_name / last_name from existing display_name without altering display_name
UPDATE "participants"
SET "first_name" = CASE
  WHEN instr(trim("display_name"), ' ') > 0
    THEN substr(trim("display_name"), 1, instr(trim("display_name"), ' ') - 1)
  ELSE trim("display_name")
END,
"last_name" = CASE
  WHEN instr(trim("display_name"), ' ') > 0
    THEN trim(substr(trim("display_name"), instr(trim("display_name"), ' ') + 1))
  ELSE ''
END
WHERE "first_name" = '';

-- Backfill designated_role_key from existing UserRole assignments
UPDATE "participants"
SET "designated_role_key" = COALESCE(
  (
    SELECT r."key"
    FROM "users" u
    JOIN "user_roles" ur ON ur."user_id" = u."id"
    JOIN "roles" r ON r."id" = ur."role_id"
    WHERE u."participant_id" = "participants"."id"
    ORDER BY CASE r."key"
      WHEN 'admin' THEN 1
      WHEN 'group_manager' THEN 2
      WHEN 'member' THEN 3
      WHEN 'viewer' THEN 4
      ELSE 5
    END
    LIMIT 1
  ),
  'participant'
);

-- Pending notifications queued for pre-account participants/members (delivered when User account is created)
CREATE TABLE "pending_participant_notifications" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title_key" TEXT NOT NULL,
    "params_json" TEXT NOT NULL DEFAULT '{}',
    "deep_link" TEXT NOT NULL DEFAULT '/',
    "delivered_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pending_participant_notifications_participant_id_fkey"
      FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "pending_participant_notifications_participant_id_delivered_at_idx"
  ON "pending_participant_notifications"("participant_id", "delivered_at");
