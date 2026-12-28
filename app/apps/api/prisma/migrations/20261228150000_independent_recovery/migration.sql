-- Recovery always needs something only the account's owner has. The waiting period is gone (PD-IPA-15).
-- A recovery that was started under the earlier rule ends here and has to be started again.
UPDATE "password_reset_tokens" SET "used_at" = CAST(strftime('%s', 'now') AS INTEGER) * 1000, "outcome" = 'SUPERSEDED'
WHERE "purpose" <> 'ACTIVATION' AND "used_at" IS NULL;

ALTER TABLE "password_reset_tokens" DROP COLUMN "opens_at";
ALTER TABLE "password_reset_tokens" DROP COLUMN "code_expires_at";
ALTER TABLE "password_reset_tokens" ADD COLUMN "from_server" BOOLEAN NOT NULL DEFAULT false;
