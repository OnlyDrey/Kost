-- A bill recorded later than the month it belongs to keeps that month, and how its shares were decided (PD-IPA-10).
-- Both stay empty for every existing bill: what cannot be known is not filled in.
ALTER TABLE "expenses" ADD COLUMN "original_period_key" TEXT;
ALTER TABLE "expenses" ADD COLUMN "allocation_basis" TEXT;
