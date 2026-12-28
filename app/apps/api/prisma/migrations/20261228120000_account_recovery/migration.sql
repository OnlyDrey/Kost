-- Recovery of an account no longer lets an administrator choose or take over a password (PD-IPA-08).
ALTER TABLE "password_reset_tokens" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'PASSWORD';
ALTER TABLE "password_reset_tokens" ADD COLUMN "opens_at" DATETIME;
ALTER TABLE "password_reset_tokens" ADD COLUMN "code_expires_at" DATETIME;
ALTER TABLE "password_reset_tokens" ADD COLUMN "outcome" TEXT;

UPDATE "password_reset_tokens" SET "purpose" = 'ACTIVATION'
WHERE "user_id" IN (SELECT "id" FROM "users" WHERE "is_active" = 0 AND "deactivated_at" IS NULL);

-- Earlier reset links were made without the new safeguards, so the open ones end here.
UPDATE "password_reset_tokens" SET "used_at" = CAST(strftime('%s', 'now') AS INTEGER) * 1000, "outcome" = 'SUPERSEDED'
WHERE "purpose" = 'PASSWORD' AND "used_at" IS NULL;
