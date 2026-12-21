-- AlterTable
ALTER TABLE "salary_profiles" ADD COLUMN "expired_basis_confirm_reason" TEXT;
ALTER TABLE "salary_profiles" ADD COLUMN "expired_basis_confirmed_at" DATETIME;
ALTER TABLE "salary_profiles" ADD COLUMN "expired_basis_confirmed_by_user_id" TEXT;
ALTER TABLE "salary_profiles" ADD COLUMN "expired_basis_confirmed_until" TEXT;

-- CreateTable
CREATE TABLE "auth_security_policy" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "min_password_only_length" INTEGER NOT NULL DEFAULT 15,
    "min_password_with_totp_length" INTEGER NOT NULL DEFAULT 8,
    "max_failed_login_attempts" INTEGER NOT NULL DEFAULT 5,
    "lockout_duration_minutes" INTEGER NOT NULL DEFAULT 15,
    "updated_by_user_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "expense_allocation_revisions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "expense_id" TEXT NOT NULL,
    "salary_version_id" TEXT,
    "effective_from" TEXT,
    "trigger_reason" TEXT NOT NULL,
    "previous_shares_json" TEXT NOT NULL,
    "new_shares_json" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "actor_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "expense_allocation_revisions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_allocation_revisions_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_contributions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "participant_name_snapshot" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "contribution_date" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "source_expense_payment_id" TEXT,
    "is_reversed" BOOLEAN NOT NULL DEFAULT false,
    "reversed_at" DATETIME,
    "idempotency_key" TEXT,
    "created_by_user_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "contributions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_source_expense_payment_id_fkey" FOREIGN KEY ("source_expense_payment_id") REFERENCES "expense_payments" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_contributions" ("amount_minor", "contribution_date", "created_at", "created_by_user_id", "description", "group_id", "household_id", "id", "idempotency_key", "participant_id", "participant_name_snapshot", "period_id", "period_key", "updated_at", "version") SELECT "amount_minor", "contribution_date", "created_at", "created_by_user_id", "description", "group_id", "household_id", "id", "idempotency_key", "participant_id", "participant_name_snapshot", "period_id", "period_key", "updated_at", "version" FROM "contributions";
DROP TABLE "contributions";
ALTER TABLE "new_contributions" RENAME TO "contributions";
CREATE UNIQUE INDEX "contributions_source_expense_payment_id_key" ON "contributions"("source_expense_payment_id");
CREATE UNIQUE INDEX "contributions_idempotency_key_key" ON "contributions"("idempotency_key");
CREATE INDEX "contributions_group_id_period_key_is_reversed_idx" ON "contributions"("group_id", "period_key", "is_reversed");
CREATE INDEX "contributions_participant_id_period_key_idx" ON "contributions"("participant_id", "period_key");
CREATE TABLE "new_household_settings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "currency_symbol" TEXT NOT NULL DEFAULT 'kr',
    "time_zone" TEXT NOT NULL DEFAULT 'Europe/Oslo',
    "default_language" TEXT NOT NULL DEFAULT 'nb',
    "session_duration_minutes" INTEGER NOT NULL DEFAULT 480,
    "remember_me_days" INTEGER NOT NULL DEFAULT 30,
    "reauth_window_minutes" INTEGER NOT NULL DEFAULT 10,
    "temp_admin_default_minutes" INTEGER NOT NULL DEFAULT 30,
    "upcoming_due_lead_days" INTEGER NOT NULL DEFAULT 5,
    "subscription_lead_days" INTEGER NOT NULL DEFAULT 14,
    "subscription_cancellation_lead_days" INTEGER NOT NULL DEFAULT 14,
    "auto_payment_enabled" BOOLEAN NOT NULL DEFAULT false,
    "backup_schedule_cron" TEXT NOT NULL DEFAULT '0 3 * * *',
    "backup_retention_days" INTEGER NOT NULL DEFAULT 30,
    "log_level" TEXT NOT NULL DEFAULT 'info',
    "security_log_retention_days" INTEGER NOT NULL DEFAULT 365,
    "technical_log_retention_days" INTEGER NOT NULL DEFAULT 90,
    "maintenance_mode" BOOLEAN NOT NULL DEFAULT false,
    "setup_completed_at" DATETIME,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "household_settings_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_household_settings" ("auto_payment_enabled", "backup_retention_days", "backup_schedule_cron", "created_at", "currency_symbol", "default_language", "household_id", "id", "log_level", "maintenance_mode", "reauth_window_minutes", "remember_me_days", "security_log_retention_days", "session_duration_minutes", "setup_completed_at", "subscription_lead_days", "technical_log_retention_days", "temp_admin_default_minutes", "time_zone", "upcoming_due_lead_days", "updated_at", "version") SELECT "auto_payment_enabled", "backup_retention_days", "backup_schedule_cron", "created_at", "currency_symbol", "default_language", "household_id", "id", "log_level", "maintenance_mode", "reauth_window_minutes", "remember_me_days", "security_log_retention_days", "session_duration_minutes", "setup_completed_at", "subscription_lead_days", "technical_log_retention_days", "temp_admin_default_minutes", "time_zone", "upcoming_due_lead_days", "updated_at", "version" FROM "household_settings";
DROP TABLE "household_settings";
ALTER TABLE "new_household_settings" RENAME TO "household_settings";
CREATE UNIQUE INDEX "household_settings_household_id_key" ON "household_settings"("household_id");
CREATE TABLE "new_period_corrections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "period_id" TEXT NOT NULL,
    "target_active_period_id" TEXT,
    "group_id" TEXT,
    "participant_id" TEXT,
    "reference_type" TEXT NOT NULL,
    "reference_id" TEXT NOT NULL,
    "delta_minor" BIGINT NOT NULL,
    "description" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "allocation_shares_json" TEXT,
    "reverses_correction_id" TEXT,
    "is_applied_to_reconciliation" BOOLEAN NOT NULL DEFAULT true,
    "idempotency_key" TEXT,
    "metadata_json" TEXT NOT NULL DEFAULT '{}',
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "period_corrections_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "period_corrections_target_active_period_id_fkey" FOREIGN KEY ("target_active_period_id") REFERENCES "periods" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_period_corrections" ("created_at", "created_by_name", "created_by_user_id", "delta_minor", "description", "id", "metadata_json", "period_id", "reason", "reference_id", "reference_type", "target_active_period_id") SELECT "created_at", "created_by_name", "created_by_user_id", "delta_minor", "description", "id", "metadata_json", "period_id", "reason", "reference_id", "reference_type", "target_active_period_id" FROM "period_corrections";
DROP TABLE "period_corrections";
ALTER TABLE "new_period_corrections" RENAME TO "period_corrections";
CREATE UNIQUE INDEX "period_corrections_reverses_correction_id_key" ON "period_corrections"("reverses_correction_id");
CREATE UNIQUE INDEX "period_corrections_idempotency_key_key" ON "period_corrections"("idempotency_key");
CREATE INDEX "period_corrections_period_id_created_at_idx" ON "period_corrections"("period_id", "created_at");
CREATE INDEX "period_corrections_target_active_period_id_idx" ON "period_corrections"("target_active_period_id");
CREATE INDEX "period_corrections_group_id_target_active_period_id_idx" ON "period_corrections"("group_id", "target_active_period_id");
CREATE TABLE "new_refinancing_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "new_loan_id" TEXT NOT NULL,
    "old_loan_ids_json" TEXT NOT NULL,
    "inputs_json" TEXT NOT NULL,
    "fee_minor" BIGINT NOT NULL DEFAULT 0,
    "fee_allocation_mode" TEXT NOT NULL DEFAULT 'RESULTING_SPLIT',
    "resulting_split_json" TEXT NOT NULL,
    "old_loans_closed_atomically" BOOLEAN NOT NULL DEFAULT false,
    "idempotency_key" TEXT,
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "refinancing_records_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "refinancing_records_new_loan_id_fkey" FOREIGN KEY ("new_loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_refinancing_records" ("created_at", "created_by_user_id", "fee_allocation_mode", "fee_minor", "household_id", "id", "inputs_json", "new_loan_id", "old_loan_ids_json", "resulting_split_json") SELECT "created_at", "created_by_user_id", "fee_allocation_mode", "fee_minor", "household_id", "id", "inputs_json", "new_loan_id", "old_loan_ids_json", "resulting_split_json" FROM "refinancing_records";
DROP TABLE "refinancing_records";
ALTER TABLE "new_refinancing_records" RENAME TO "refinancing_records";
CREATE UNIQUE INDEX "refinancing_records_new_loan_id_key" ON "refinancing_records"("new_loan_id");
CREATE UNIQUE INDEX "refinancing_records_idempotency_key_key" ON "refinancing_records"("idempotency_key");
CREATE TABLE "new_subscriptions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "expense_template_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vendor_id" TEXT,
    "owner_participant_id" TEXT,
    "website" TEXT,
    "billing_interval_label" TEXT NOT NULL DEFAULT 'monthly',
    "next_renewal_date" TEXT,
    "binding_end_date" TEXT,
    "cancellation_deadline" TEXT,
    "renewal_reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
    "renewal_lead_days" INTEGER,
    "cancellation_reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
    "cancellation_lead_days" INTEGER,
    "reminder_recipient_user_ids_json" TEXT,
    "start_date" TEXT NOT NULL,
    "end_date" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "subscriptions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "subscriptions_expense_template_id_fkey" FOREIGN KEY ("expense_template_id") REFERENCES "expense_templates" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "subscriptions_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "subscriptions_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_subscriptions" ("billing_interval_label", "binding_end_date", "cancellation_deadline", "created_at", "end_date", "expense_template_id", "household_id", "id", "name", "next_renewal_date", "owner_participant_id", "start_date", "status", "updated_at", "vendor_id", "version", "website") SELECT "billing_interval_label", "binding_end_date", "cancellation_deadline", "created_at", "end_date", "expense_template_id", "household_id", "id", "name", "next_renewal_date", "owner_participant_id", "start_date", "status", "updated_at", "vendor_id", "version", "website" FROM "subscriptions";
DROP TABLE "subscriptions";
ALTER TABLE "new_subscriptions" RENAME TO "subscriptions";
CREATE UNIQUE INDEX "subscriptions_expense_template_id_key" ON "subscriptions"("expense_template_id");
CREATE INDEX "subscriptions_household_id_status_idx" ON "subscriptions"("household_id", "status");
CREATE TABLE "new_temporary_admin_access" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "target_participant_id" TEXT NOT NULL,
    "access_level" TEXT NOT NULL DEFAULT 'READ',
    "scope_modules_json" TEXT NOT NULL DEFAULT '["salaries","expenses","loans","credit_cards","private_loans","audit","groups"]',
    "write_approval_status" TEXT NOT NULL DEFAULT 'NONE',
    "write_approved_by_user_id" TEXT,
    "write_approved_at" DATETIME,
    "write_approval_reason" TEXT,
    "reason" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "revoked_at" DATETIME,
    "revoked_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "temporary_admin_access_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "temporary_admin_access_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "temporary_admin_access_target_participant_id_fkey" FOREIGN KEY ("target_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_temporary_admin_access" ("admin_user_id", "created_at", "expires_at", "household_id", "id", "reason", "revoked_at", "revoked_by_user_id", "target_participant_id") SELECT "admin_user_id", "created_at", "expires_at", "household_id", "id", "reason", "revoked_at", "revoked_by_user_id", "target_participant_id" FROM "temporary_admin_access";
DROP TABLE "temporary_admin_access";
ALTER TABLE "new_temporary_admin_access" RENAME TO "temporary_admin_access";
CREATE INDEX "temporary_admin_access_admin_user_id_target_participant_id_expires_at_idx" ON "temporary_admin_access"("admin_user_id", "target_participant_id", "expires_at");
CREATE TABLE "new_users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "participant_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "username_norm" TEXT NOT NULL,
    "email" TEXT,
    "email_norm" TEXT,
    "password_hash" TEXT NOT NULL,
    "password_meets_password_only_policy" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deactivated_at" DATETIME,
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" DATETIME,
    "last_login_at" DATETIME,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "users_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_users" ("created_at", "deactivated_at", "email", "email_norm", "failed_login_count", "id", "is_active", "last_login_at", "locked_until", "participant_id", "password_hash", "updated_at", "username", "username_norm", "version") SELECT "created_at", "deactivated_at", "email", "email_norm", "failed_login_count", "id", "is_active", "last_login_at", "locked_until", "participant_id", "password_hash", "updated_at", "username", "username_norm", "version" FROM "users";
DROP TABLE "users";
ALTER TABLE "new_users" RENAME TO "users";
CREATE UNIQUE INDEX "users_participant_id_key" ON "users"("participant_id");
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
CREATE UNIQUE INDEX "users_username_norm_key" ON "users"("username_norm");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_email_norm_key" ON "users"("email_norm");
CREATE INDEX "users_is_active_idx" ON "users"("is_active");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "expense_allocation_revisions_expense_id_created_at_idx" ON "expense_allocation_revisions"("expense_id", "created_at");

-- CreateIndex
CREATE INDEX "expense_allocation_revisions_salary_version_id_idx" ON "expense_allocation_revisions"("salary_version_id");

