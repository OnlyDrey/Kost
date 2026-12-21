-- CreateTable
CREATE TABLE "households" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "household_settings" (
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

-- CreateTable
CREATE TABLE "participants" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" DATETIME,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "participants_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "participant_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "username_norm" TEXT NOT NULL,
    "email" TEXT,
    "email_norm" TEXT,
    "password_hash" TEXT NOT NULL,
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

-- CreateTable
CREATE TABLE "user_preferences" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'nb',
    "locale" TEXT NOT NULL DEFAULT 'nb-NO',
    "theme" TEXT NOT NULL DEFAULT 'system',
    "accent_color" TEXT NOT NULL DEFAULT '#356953',
    "dashboard_layout_json" TEXT NOT NULL DEFAULT '["income","expenses","share","contributions","settlement","debt","upcoming","categories"]',
    "saved_filters_json" TEXT NOT NULL DEFAULT '{}',
    "saved_table_layouts_json" TEXT NOT NULL DEFAULT '{}',
    "notification_prefs_json" TEXT NOT NULL DEFAULT '{"upcomingDue":true,"overdue":true,"subscriptionRenewal":true,"periodReminder":true,"pushEnabled":false}',
    "profile_avatar_path" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "user_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "csrf_token_hash" TEXT NOT NULL,
    "remember_me" BOOLEAN NOT NULL DEFAULT false,
    "device_label" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "expires_at" DATETIME NOT NULL,
    "reauthenticated_at" DATETIME,
    "revoked_at" DATETIME,
    "last_active_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "participant_id" TEXT,
    "display_name" TEXT NOT NULL,
    "email" TEXT,
    "role_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "accepted_at" DATETIME,
    "revoked_at" DATETIME,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "invitations_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "invitations_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "invitations_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "used_at" DATETIME,
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "totp_secrets" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "encrypted_secret" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "totp_secrets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "recovery_codes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT,
    "actor_user_id" TEXT,
    "actor_name" TEXT NOT NULL,
    "target_user_id" TEXT,
    "event_type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "ip_address" TEXT,
    "user_agent" TEXT,
    "metadata_json" TEXT NOT NULL DEFAULT '{}',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "security_events_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "roles_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "role_grants" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "role_id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "field_name" TEXT,
    "effect" TEXT NOT NULL DEFAULT 'ALLOW',
    CONSTRAINT "role_grants_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "assigned_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "access_grants" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "group_id" TEXT,
    "object_type" TEXT,
    "object_id" TEXT,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "field_name" TEXT,
    "effect" TEXT NOT NULL DEFAULT 'ALLOW',
    "reason" TEXT NOT NULL DEFAULT '',
    "expires_at" DATETIME,
    "granted_by_user_id" TEXT NOT NULL,
    "revoked_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "access_grants_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "access_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "access_grants_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "access_requests" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "requester_user_id" TEXT NOT NULL,
    "group_id" TEXT,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requested_expiry" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewed_by_user_id" TEXT,
    "reviewed_at" DATETIME,
    "review_note" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "access_requests_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "access_requests_requester_user_id_fkey" FOREIGN KEY ("requester_user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "access_requests_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "temporary_admin_access" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "target_participant_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "revoked_at" DATETIME,
    "revoked_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "temporary_admin_access_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "temporary_admin_access_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "temporary_admin_access_target_participant_id_fkey" FOREIGN KEY ("target_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "financial_groups" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT 'SHARED',
    "owner_participant_id" TEXT,
    "default_allocation_rule_id" TEXT,
    "require_action_approval" BOOLEAN NOT NULL DEFAULT false,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "financial_groups_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_groups_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "financial_groups_default_allocation_rule_id_fkey" FOREIGN KEY ("default_allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "group_memberships" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "group_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "display_name_snapshot" TEXT NOT NULL,
    "valid_from" TEXT NOT NULL,
    "valid_to" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "group_memberships_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "group_memberships_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "default_allocation_rule_id" TEXT,
    "artwork_kind" TEXT NOT NULL DEFAULT 'auto',
    "artwork_value" TEXT NOT NULL DEFAULT '',
    "artwork_color" TEXT NOT NULL DEFAULT 'auto',
    "artwork_image_path" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "categories_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "categories_default_allocation_rule_id_fkey" FOREIGN KEY ("default_allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "vendors" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "artwork_kind" TEXT NOT NULL DEFAULT 'auto',
    "artwork_value" TEXT NOT NULL DEFAULT '',
    "artwork_color" TEXT NOT NULL DEFAULT 'auto',
    "artwork_image_path" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "vendors_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "artwork_kind" TEXT NOT NULL DEFAULT 'auto',
    "artwork_value" TEXT NOT NULL DEFAULT '',
    "artwork_color" TEXT NOT NULL DEFAULT 'auto',
    "artwork_image_path" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "payment_methods_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "salary_profiles" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "employer_name" TEXT NOT NULL DEFAULT '',
    "job_title" TEXT NOT NULL DEFAULT '',
    "active_from" TEXT,
    "active_to" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "salary_profiles_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "salary_profiles_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "salary_versions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "salary_profile_id" TEXT NOT NULL,
    "valid_from" TEXT NOT NULL,
    "input_basis" TEXT NOT NULL DEFAULT 'ANNUAL',
    "input_amount_minor" BIGINT NOT NULL,
    "gross_annual_minor" BIGINT NOT NULL,
    "tax_percent_bps" INTEGER NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "percent_change_bps" INTEGER,
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "salary_versions_salary_profile_id_fkey" FOREIGN KEY ("salary_profile_id") REFERENCES "salary_profiles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "salary_components" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "salary_version_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DEDUCTION',
    "tax_treatment" TEXT NOT NULL DEFAULT 'POST_TAX',
    CONSTRAINT "salary_components_salary_version_id_fkey" FOREIGN KEY ("salary_version_id") REFERENCES "salary_versions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "salary_period_actuals" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "salary_profile_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "expected_net_minor" BIGINT NOT NULL,
    "actual_net_minor" BIGINT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "updated_by_user_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "salary_period_actuals_salary_profile_id_fkey" FOREIGN KEY ("salary_profile_id") REFERENCES "salary_profiles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "allocation_rules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL DEFAULT 'GENERAL',
    "group_id" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "allocation_rules_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "allocation_rules_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "allocation_rule_versions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "allocation_rule_id" TEXT NOT NULL,
    "version_number" INTEGER NOT NULL,
    "effective_from" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "remainder_method" TEXT,
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "allocation_rule_versions_allocation_rule_id_fkey" FOREIGN KEY ("allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "allocation_rule_members" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "allocation_rule_version_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "percent_bps" INTEGER,
    "fixed_amount_minor" BIGINT,
    "weight" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "allocation_rule_members_allocation_rule_version_id_fkey" FOREIGN KEY ("allocation_rule_version_id") REFERENCES "allocation_rule_versions" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "allocation_rule_members_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "periods" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "opened_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opened_by_user_id" TEXT,
    "closed_at" DATETIME,
    "closed_by_user_id" TEXT,
    "reopened_at" DATETIME,
    "reopened_by_user_id" TEXT,
    "reopen_reason" TEXT,
    "active_revision_number" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "periods_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "period_revisions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "period_id" TEXT NOT NULL,
    "revision_number" INTEGER NOT NULL,
    "snapshot_json" TEXT NOT NULL,
    "warnings_json" TEXT NOT NULL DEFAULT '[]',
    "reason" TEXT,
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "period_revisions_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "period_corrections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "period_id" TEXT NOT NULL,
    "target_active_period_id" TEXT,
    "reference_type" TEXT NOT NULL,
    "reference_id" TEXT NOT NULL,
    "delta_minor" BIGINT NOT NULL,
    "description" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "metadata_json" TEXT NOT NULL DEFAULT '{}',
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "period_corrections_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "period_corrections_target_active_period_id_fkey" FOREIGN KEY ("target_active_period_id") REFERENCES "periods" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "expense_templates" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "group_id" TEXT NOT NULL,
    "owner_participant_id" TEXT,
    "category_id" TEXT,
    "vendor_id" TEXT,
    "payment_method_id" TEXT,
    "allocation_rule_id" TEXT,
    "responsible_payer_id" TEXT,
    "amount_state" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "amount_minor" BIGINT,
    "expected_minor" BIGINT,
    "auto_mark_paid" BOOLEAN NOT NULL DEFAULT false,
    "recurrence_unit" TEXT NOT NULL DEFAULT 'MONTH',
    "recurrence_interval" INTEGER NOT NULL DEFAULT 1,
    "anchor_day" INTEGER NOT NULL DEFAULT 1,
    "start_date" TEXT NOT NULL,
    "end_date" TEXT,
    "max_occurrences" INTEGER,
    "generated_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "expense_templates_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_responsible_payer_id_fkey" FOREIGN KEY ("responsible_payer_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expense_templates_allocation_rule_id_fkey" FOREIGN KEY ("allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "template_lines" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "template_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "template_lines_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "expense_templates" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "subscriptions" (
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

-- CreateTable
CREATE TABLE "subscription_price_versions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscription_id" TEXT NOT NULL,
    "effective_from" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscription_price_versions_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "template_id" TEXT,
    "occurrence_key" TEXT,
    "loan_installment_id" TEXT,
    "credit_card_id" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "group_id" TEXT NOT NULL,
    "owner_participant_id" TEXT,
    "category_id" TEXT,
    "vendor_id" TEXT,
    "payment_method_id" TEXT,
    "allocation_rule_id" TEXT,
    "allocation_rule_version_id" TEXT,
    "responsible_payer_id" TEXT,
    "due_date" TEXT NOT NULL,
    "amount_state" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "final_amount_minor" BIGINT,
    "expected_amount_minor" BIGINT,
    "auto_mark_paid" BOOLEAN NOT NULL DEFAULT false,
    "requires_manual_confirm" BOOLEAN NOT NULL DEFAULT false,
    "is_cancelled" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" DATETIME,
    "cancel_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "expenses_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expenses_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expenses_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "expense_templates" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_loan_installment_id_fkey" FOREIGN KEY ("loan_installment_id") REFERENCES "loan_installments" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_credit_card_id_fkey" FOREIGN KEY ("credit_card_id") REFERENCES "credit_cards" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expenses_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_responsible_payer_id_fkey" FOREIGN KEY ("responsible_payer_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_allocation_rule_id_fkey" FOREIGN KEY ("allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "expenses_allocation_rule_version_id_fkey" FOREIGN KEY ("allocation_rule_version_id") REFERENCES "allocation_rule_versions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "expense_lines" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expense_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "expense_lines_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "expense_allocations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expense_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "participant_name_snapshot" TEXT NOT NULL,
    "share_minor" BIGINT NOT NULL,
    "share_percent_bps" INTEGER NOT NULL,
    "allocation_rule_version_id" TEXT,
    "is_frozen" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "expense_allocations_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "expense_allocations_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_allocations_allocation_rule_version_id_fkey" FOREIGN KEY ("allocation_rule_version_id") REFERENCES "allocation_rule_versions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "expense_payments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "expense_id" TEXT NOT NULL,
    "payer_participant_id" TEXT NOT NULL,
    "payer_name_snapshot" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "payment_date" TEXT NOT NULL,
    "payment_method_id" TEXT,
    "is_auto_marked" BOOLEAN NOT NULL DEFAULT false,
    "loan_principal_minor" BIGINT,
    "loan_interest_minor" BIGINT,
    "loan_fee_minor" BIGINT,
    "idempotency_key" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "is_reversed" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "expense_payments_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_payments_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_payments_payer_participant_id_fkey" FOREIGN KEY ("payer_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "expense_payments_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "payment_reversals" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payment_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "reversed_by_user_id" TEXT,
    "reversed_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_reversals_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "expense_payments" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "contributions" (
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
    "idempotency_key" TEXT,
    "created_by_user_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "contributions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contributions_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "coverage_attributions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "expense_id" TEXT,
    "covered_by_participant_id" TEXT NOT NULL,
    "covered_for_participant_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "coverage_attributions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "coverage_attributions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "coverage_attributions_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "coverage_attributions_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "coverage_attributions_covered_by_participant_id_fkey" FOREIGN KEY ("covered_by_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "coverage_attributions_covered_for_participant_id_fkey" FOREIGN KEY ("covered_for_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "settlements" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "from_participant_id" TEXT NOT NULL,
    "from_name_snapshot" TEXT NOT NULL,
    "to_participant_id" TEXT NOT NULL,
    "to_name_snapshot" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "settlement_date" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "initiated_by_role" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approved_by_user_id" TEXT,
    "approved_by_name" TEXT,
    "approval_reason" TEXT,
    "approved_at" DATETIME,
    "idempotency_key" TEXT,
    "created_by_user_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "settlements_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "settlements_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "settlements_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "settlements_from_participant_id_fkey" FOREIGN KEY ("from_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "settlements_to_participant_id_fkey" FOREIGN KEY ("to_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "balance_adjustments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "previous_balance_minor" BIGINT NOT NULL,
    "adjustment_minor" BIGINT NOT NULL,
    "new_balance_minor" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "balance_adjustments_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "balance_adjustments_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "balance_adjustments_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "balance_adjustments_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "repayment_plans" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "from_participant_id" TEXT NOT NULL,
    "to_participant_id" TEXT NOT NULL,
    "total_amount_minor" BIGINT NOT NULL,
    "monthly_amount_minor" BIGINT NOT NULL,
    "remaining_minor" BIGINT NOT NULL,
    "start_period_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "description" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "repayment_plans_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "repayment_plans_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "repayment_plans_from_participant_id_fkey" FOREIGN KEY ("from_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "repayment_plans_to_participant_id_fkey" FOREIGN KEY ("to_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loans" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "loan_type" TEXT NOT NULL,
    "repayment_model" TEXT NOT NULL,
    "lender_vendor_id" TEXT,
    "lender_name" TEXT NOT NULL DEFAULT '',
    "account_ref" TEXT,
    "group_id" TEXT NOT NULL,
    "owner_participant_id" TEXT,
    "original_principal_minor" BIGINT NOT NULL,
    "current_actual_balance_minor" BIGINT NOT NULL,
    "nominal_rate_bps" INTEGER NOT NULL,
    "effective_rate_bps" INTEGER,
    "scheduled_term_minor" BIGINT NOT NULL,
    "term_fee_minor" BIGINT NOT NULL DEFAULT 0,
    "due_day" INTEGER NOT NULL DEFAULT 15,
    "start_date" TEXT NOT NULL,
    "end_date" TEXT,
    "remaining_months" INTEGER NOT NULL,
    "term_allocation_rule_id" TEXT,
    "debt_allocation_rule_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "closed_at" DATETIME,
    "close_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "loans_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "loans_lender_vendor_id_fkey" FOREIGN KEY ("lender_vendor_id") REFERENCES "vendors" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "loans_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "loans_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "loans_term_allocation_rule_id_fkey" FOREIGN KEY ("term_allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "loans_debt_allocation_rule_id_fkey" FOREIGN KEY ("debt_allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loan_borrowers" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "loan_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'PRIMARY',
    CONSTRAINT "loan_borrowers_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "loan_borrowers_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loan_term_history" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "loan_id" TEXT NOT NULL,
    "effective_from" TEXT NOT NULL,
    "nominal_rate_bps" INTEGER NOT NULL,
    "effective_rate_bps" INTEGER,
    "term_fee_minor" BIGINT NOT NULL,
    "scheduled_term_minor" BIGINT NOT NULL,
    "adjustment_mode" TEXT NOT NULL DEFAULT 'ADJUST_PAYMENT',
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loan_term_history_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loan_deferrals" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "loan_id" TEXT NOT NULL,
    "start_date" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loan_deferrals_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loan_schedule_versions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "loan_id" TEXT NOT NULL,
    "version_number" INTEGER NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'Initial schedule',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loan_schedule_versions_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loan_installments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "schedule_version_id" TEXT NOT NULL,
    "installment_number" INTEGER NOT NULL,
    "period_key" TEXT NOT NULL,
    "due_date" TEXT NOT NULL,
    "opening_balance_minor" BIGINT NOT NULL,
    "principal_minor" BIGINT NOT NULL,
    "interest_minor" BIGINT NOT NULL,
    "fee_minor" BIGINT NOT NULL,
    "total_minor" BIGINT NOT NULL,
    "closing_balance_minor" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    CONSTRAINT "loan_installments_schedule_version_id_fkey" FOREIGN KEY ("schedule_version_id") REFERENCES "loan_schedule_versions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "loan_principal_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "loan_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "balance_after_minor" BIGINT NOT NULL,
    "effective_date" TEXT NOT NULL,
    "source_payment_id" TEXT,
    "linked_expense_id" TEXT,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" TEXT,
    "created_by_name" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loan_principal_events_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "refinancing_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "new_loan_id" TEXT NOT NULL,
    "old_loan_ids_json" TEXT NOT NULL,
    "inputs_json" TEXT NOT NULL,
    "fee_minor" BIGINT NOT NULL DEFAULT 0,
    "fee_allocation_mode" TEXT NOT NULL DEFAULT 'RESULTING_SPLIT',
    "resulting_split_json" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "refinancing_records_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "refinancing_records_new_loan_id_fkey" FOREIGN KEY ("new_loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "credit_cards" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vendor_id" TEXT,
    "owner_participant_id" TEXT NOT NULL,
    "group_id" TEXT,
    "credit_limit_minor" BIGINT NOT NULL,
    "carried_debt_minor" BIGINT NOT NULL DEFAULT 0,
    "nominal_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "due_day" INTEGER NOT NULL DEFAULT 20,
    "allocation_rule_id" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "credit_cards_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "credit_cards_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "credit_cards_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "credit_cards_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "credit_cards_allocation_rule_id_fkey" FOREIGN KEY ("allocation_rule_id") REFERENCES "allocation_rules" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "private_loans" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "owner_participant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "counterparty_participant_id" TEXT,
    "counterparty_name" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "initial_principal_minor" BIGINT NOT NULL,
    "remaining_principal_minor" BIGINT NOT NULL,
    "loan_date" TEXT NOT NULL,
    "due_date" TEXT,
    "has_schedule" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "private_loans_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "private_loans_owner_participant_id_fkey" FOREIGN KEY ("owner_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "private_loans_counterparty_participant_id_fkey" FOREIGN KEY ("counterparty_participant_id") REFERENCES "participants" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "private_loan_payments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "private_loan_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "payment_date" TEXT NOT NULL,
    "linked_expense_id" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "private_loan_payments_private_loan_id_fkey" FOREIGN KEY ("private_loan_id") REFERENCES "private_loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "saved_reports" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "report_type" TEXT NOT NULL,
    "config_json" TEXT NOT NULL,
    "is_shared" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "saved_reports_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "saved_reports_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title_key" TEXT NOT NULL,
    "params_json" TEXT NOT NULL DEFAULT '{}',
    "deep_link" TEXT NOT NULL DEFAULT '/',
    "dedupe_key" TEXT,
    "read_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "device_label" TEXT NOT NULL DEFAULT '',
    "enabled_types_json" TEXT NOT NULL DEFAULT '["UPCOMING_DUE","OVERDUE","SUBSCRIPTION_RENEWAL"]',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "background_job_runs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT,
    "job_name" TEXT NOT NULL,
    "run_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" DATETIME,
    "summary_json" TEXT,
    "error_message" TEXT,
    CONSTRAINT "background_job_runs_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "actor_name" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "reason" TEXT,
    "before_json" TEXT,
    "after_json" TEXT,
    "metadata_json" TEXT NOT NULL DEFAULT '{}',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_events_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "backup_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "checksum_sha256" TEXT NOT NULL,
    "is_encrypted" BOOLEAN NOT NULL DEFAULT false,
    "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
    "schema_version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "created_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "backup_records_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scope_key" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body_json" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "household_settings_household_id_key" ON "household_settings"("household_id");

-- CreateIndex
CREATE INDEX "participants_household_id_is_archived_idx" ON "participants"("household_id", "is_archived");

-- CreateIndex
CREATE UNIQUE INDEX "users_participant_id_key" ON "users"("participant_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_norm_key" ON "users"("username_norm");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_norm_key" ON "users"("email_norm");

-- CreateIndex
CREATE INDEX "users_is_active_idx" ON "users"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "user_preferences_user_id_key" ON "user_preferences"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_revoked_at_idx" ON "sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_household_id_expires_at_idx" ON "invitations"("household_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_expires_at_idx" ON "password_reset_tokens"("user_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "totp_secrets_user_id_key" ON "totp_secrets"("user_id");

-- CreateIndex
CREATE INDEX "recovery_codes_user_id_used_at_idx" ON "recovery_codes"("user_id", "used_at");

-- CreateIndex
CREATE INDEX "security_events_household_id_created_at_idx" ON "security_events"("household_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_event_type_created_at_idx" ON "security_events"("event_type", "created_at");

-- CreateIndex
CREATE INDEX "security_events_target_user_id_created_at_idx" ON "security_events"("target_user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "roles_household_id_key_key" ON "roles"("household_id", "key");

-- CreateIndex
CREATE INDEX "role_grants_role_id_module_action_idx" ON "role_grants"("role_id", "module", "action");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_user_id_role_id_key" ON "user_roles"("user_id", "role_id");

-- CreateIndex
CREATE INDEX "access_grants_user_id_module_action_idx" ON "access_grants"("user_id", "module", "action");

-- CreateIndex
CREATE INDEX "access_grants_household_id_revoked_at_idx" ON "access_grants"("household_id", "revoked_at");

-- CreateIndex
CREATE INDEX "access_requests_household_id_status_idx" ON "access_requests"("household_id", "status");

-- CreateIndex
CREATE INDEX "temporary_admin_access_admin_user_id_target_participant_id_expires_at_idx" ON "temporary_admin_access"("admin_user_id", "target_participant_id", "expires_at");

-- CreateIndex
CREATE INDEX "financial_groups_household_id_type_is_archived_idx" ON "financial_groups"("household_id", "type", "is_archived");

-- CreateIndex
CREATE INDEX "group_memberships_participant_id_status_idx" ON "group_memberships"("participant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "group_memberships_group_id_participant_id_key" ON "group_memberships"("group_id", "participant_id");

-- CreateIndex
CREATE INDEX "categories_household_id_is_archived_idx" ON "categories"("household_id", "is_archived");

-- CreateIndex
CREATE INDEX "vendors_household_id_is_archived_idx" ON "vendors"("household_id", "is_archived");

-- CreateIndex
CREATE INDEX "payment_methods_household_id_is_archived_idx" ON "payment_methods"("household_id", "is_archived");

-- CreateIndex
CREATE UNIQUE INDEX "salary_profiles_participant_id_key" ON "salary_profiles"("participant_id");

-- CreateIndex
CREATE INDEX "salary_profiles_household_id_idx" ON "salary_profiles"("household_id");

-- CreateIndex
CREATE INDEX "salary_versions_salary_profile_id_valid_from_idx" ON "salary_versions"("salary_profile_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "salary_period_actuals_salary_profile_id_period_key_key" ON "salary_period_actuals"("salary_profile_id", "period_key");

-- CreateIndex
CREATE INDEX "allocation_rules_household_id_is_archived_idx" ON "allocation_rules"("household_id", "is_archived");

-- CreateIndex
CREATE INDEX "allocation_rule_versions_allocation_rule_id_effective_from_idx" ON "allocation_rule_versions"("allocation_rule_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "allocation_rule_versions_allocation_rule_id_version_number_key" ON "allocation_rule_versions"("allocation_rule_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "allocation_rule_members_allocation_rule_version_id_participant_id_key" ON "allocation_rule_members"("allocation_rule_version_id", "participant_id");

-- CreateIndex
CREATE INDEX "periods_household_id_status_idx" ON "periods"("household_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "periods_household_id_period_key_key" ON "periods"("household_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "period_revisions_period_id_revision_number_key" ON "period_revisions"("period_id", "revision_number");

-- CreateIndex
CREATE INDEX "period_corrections_period_id_created_at_idx" ON "period_corrections"("period_id", "created_at");

-- CreateIndex
CREATE INDEX "period_corrections_target_active_period_id_idx" ON "period_corrections"("target_active_period_id");

-- CreateIndex
CREATE INDEX "expense_templates_household_id_status_idx" ON "expense_templates"("household_id", "status");

-- CreateIndex
CREATE INDEX "expense_templates_group_id_idx" ON "expense_templates"("group_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_expense_template_id_key" ON "subscriptions"("expense_template_id");

-- CreateIndex
CREATE INDEX "subscriptions_household_id_status_idx" ON "subscriptions"("household_id", "status");

-- CreateIndex
CREATE INDEX "subscription_price_versions_subscription_id_effective_from_idx" ON "subscription_price_versions"("subscription_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_loan_installment_id_key" ON "expenses"("loan_installment_id");

-- CreateIndex
CREATE INDEX "expenses_household_id_period_key_due_date_idx" ON "expenses"("household_id", "period_key", "due_date");

-- CreateIndex
CREATE INDEX "expenses_group_id_period_key_idx" ON "expenses"("group_id", "period_key");

-- CreateIndex
CREATE INDEX "expenses_category_id_idx" ON "expenses"("category_id");

-- CreateIndex
CREATE INDEX "expenses_vendor_id_idx" ON "expenses"("vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_household_id_occurrence_key_key" ON "expenses"("household_id", "occurrence_key");

-- CreateIndex
CREATE INDEX "expense_allocations_participant_id_idx" ON "expense_allocations"("participant_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_allocations_expense_id_participant_id_key" ON "expense_allocations"("expense_id", "participant_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_payments_idempotency_key_key" ON "expense_payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "expense_payments_expense_id_is_reversed_idx" ON "expense_payments"("expense_id", "is_reversed");

-- CreateIndex
CREATE INDEX "expense_payments_household_id_payment_date_idx" ON "expense_payments"("household_id", "payment_date");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reversals_payment_id_key" ON "payment_reversals"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_idempotency_key_key" ON "contributions"("idempotency_key");

-- CreateIndex
CREATE INDEX "contributions_group_id_period_key_idx" ON "contributions"("group_id", "period_key");

-- CreateIndex
CREATE INDEX "contributions_participant_id_period_key_idx" ON "contributions"("participant_id", "period_key");

-- CreateIndex
CREATE INDEX "coverage_attributions_group_id_period_key_idx" ON "coverage_attributions"("group_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "settlements_idempotency_key_key" ON "settlements"("idempotency_key");

-- CreateIndex
CREATE INDEX "settlements_group_id_period_key_status_idx" ON "settlements"("group_id", "period_key", "status");

-- CreateIndex
CREATE INDEX "balance_adjustments_group_id_period_key_idx" ON "balance_adjustments"("group_id", "period_key");

-- CreateIndex
CREATE INDEX "repayment_plans_group_id_status_idx" ON "repayment_plans"("group_id", "status");

-- CreateIndex
CREATE INDEX "loans_household_id_status_idx" ON "loans"("household_id", "status");

-- CreateIndex
CREATE INDEX "loans_group_id_idx" ON "loans"("group_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_borrowers_loan_id_participant_id_key" ON "loan_borrowers"("loan_id", "participant_id");

-- CreateIndex
CREATE INDEX "loan_term_history_loan_id_effective_from_idx" ON "loan_term_history"("loan_id", "effective_from");

-- CreateIndex
CREATE INDEX "loan_deferrals_loan_id_idx" ON "loan_deferrals"("loan_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_schedule_versions_loan_id_version_number_key" ON "loan_schedule_versions"("loan_id", "version_number");

-- CreateIndex
CREATE INDEX "loan_installments_period_key_idx" ON "loan_installments"("period_key");

-- CreateIndex
CREATE UNIQUE INDEX "loan_installments_schedule_version_id_installment_number_key" ON "loan_installments"("schedule_version_id", "installment_number");

-- CreateIndex
CREATE UNIQUE INDEX "loan_principal_events_source_payment_id_key" ON "loan_principal_events"("source_payment_id");

-- CreateIndex
CREATE INDEX "loan_principal_events_loan_id_created_at_idx" ON "loan_principal_events"("loan_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "refinancing_records_new_loan_id_key" ON "refinancing_records"("new_loan_id");

-- CreateIndex
CREATE INDEX "credit_cards_household_id_is_archived_idx" ON "credit_cards"("household_id", "is_archived");

-- CreateIndex
CREATE INDEX "private_loans_household_id_owner_participant_id_direction_idx" ON "private_loans"("household_id", "owner_participant_id", "direction");

-- CreateIndex
CREATE INDEX "private_loan_payments_private_loan_id_payment_date_idx" ON "private_loan_payments"("private_loan_id", "payment_date");

-- CreateIndex
CREATE INDEX "saved_reports_household_id_owner_user_id_idx" ON "saved_reports"("household_id", "owner_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "background_job_runs_run_key_key" ON "background_job_runs"("run_key");

-- CreateIndex
CREATE INDEX "background_job_runs_job_name_started_at_idx" ON "background_job_runs"("job_name", "started_at");

-- CreateIndex
CREATE INDEX "audit_events_household_id_created_at_idx" ON "audit_events"("household_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_events_module_entity_type_entity_id_idx" ON "audit_events"("module", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_events_actor_user_id_created_at_idx" ON "audit_events"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "backup_records_household_id_created_at_idx" ON "backup_records"("household_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_scope_key_key" ON "idempotency_records"("scope_key");

-- CreateIndex
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");

