-- Covers recorded by somebody else wait here until both people have confirmed them (PD-IPA-09).
-- Nothing in this table counts in any balance; a confirmed proposal becomes a coverage attribution with the same ID.
CREATE TABLE "cover_proposals" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "household_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "original_period_key" TEXT NOT NULL,
    "expense_id" TEXT,
    "expense_state" TEXT,
    "covered_by_participant_id" TEXT NOT NULL,
    "covered_for_participant_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "by_confirmed_at" DATETIME,
    "for_confirmed_at" DATETIME,
    "closed_by_user_id" TEXT,
    "closed_reason" TEXT,
    "closed_at" DATETIME,
    "created_by_user_id" TEXT NOT NULL,
    "created_by_participant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "cover_proposals_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "cover_proposals_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "financial_groups" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "cover_proposals_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periods" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "cover_proposals_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "cover_proposals_covered_by_participant_id_fkey" FOREIGN KEY ("covered_by_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "cover_proposals_covered_for_participant_id_fkey" FOREIGN KEY ("covered_for_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "cover_proposals_created_by_participant_id_fkey" FOREIGN KEY ("created_by_participant_id") REFERENCES "participants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "cover_proposals_group_id_status_idx" ON "cover_proposals"("group_id", "status");
CREATE INDEX "cover_proposals_household_id_period_key_status_idx" ON "cover_proposals"("household_id", "period_key", "status");
