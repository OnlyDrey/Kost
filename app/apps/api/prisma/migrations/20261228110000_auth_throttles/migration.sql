-- Failed sign-ins survive a restart (PD-IPA-12). User names and addresses are stored as keyed hashes only.
CREATE TABLE "auth_throttles" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "rounds" INTEGER NOT NULL DEFAULT 0,
    "blocked_until" DATETIME,
    "last_failure_at" DATETIME NOT NULL,
    "expires_at" DATETIME NOT NULL
);
CREATE INDEX "auth_throttles_expires_at_idx" ON "auth_throttles"("expires_at");
CREATE INDEX "auth_throttles_last_failure_at_idx" ON "auth_throttles"("last_failure_at");

-- Locks and failures in force move along; nobody gets fresh attempts from an upgrade.
INSERT INTO "auth_throttles" ("key", "failures", "rounds", "blocked_until", "last_failure_at", "expires_at")
SELECT 'account:' || "id",
       CASE WHEN "locked_until" IS NULL THEN "failed_login_count" ELSE 0 END,
       CASE WHEN "locked_until" IS NULL THEN 0 ELSE 1 END,
       "locked_until", "updated_at",
       COALESCE("locked_until", "updated_at") + 86400000
FROM "users" WHERE "locked_until" IS NOT NULL OR "failed_login_count" > 0;

ALTER TABLE "users" DROP COLUMN "failed_login_count";
ALTER TABLE "users" DROP COLUMN "locked_until";
