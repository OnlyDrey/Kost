-- Additive migration: Unified first-run activation lifecycle (SetupActivationCode, SetupSession, InstallationState)
-- Safe for existing initialized and uninitialized installations. Never drops or modifies existing tables.

CREATE TABLE "setup_activation_codes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code_hmac" TEXT NOT NULL,
    "salt_hex" TEXT NOT NULL,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "expires_at" DATETIME NOT NULL,
    "consumed_at" DATETIME,
    "invalidated_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "setup_sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token_hash" TEXT NOT NULL,
    "csrf_token_hash" TEXT NOT NULL,
    "activation_code_id" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "consumed_at" DATETIME,
    "revoked_at" DATETIME,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "installation_state" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
    "household_id" TEXT NOT NULL,
    "initialized_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "setup_activation_codes_expires_at_idx" ON "setup_activation_codes"("expires_at");
CREATE INDEX "setup_activation_codes_created_at_idx" ON "setup_activation_codes"("created_at");
CREATE UNIQUE INDEX "setup_sessions_token_hash_key" ON "setup_sessions"("token_hash");
CREATE INDEX "setup_sessions_expires_at_idx" ON "setup_sessions"("expires_at");
CREATE INDEX "setup_sessions_activation_code_id_idx" ON "setup_sessions"("activation_code_id");
CREATE UNIQUE INDEX "installation_state_household_id_key" ON "installation_state"("household_id");
