-- The open month a payment for a closed month's bill is booked in. NULL means the bill's own month.
ALTER TABLE "expense_payments" ADD COLUMN "accounting_period_key" TEXT;

CREATE INDEX "expense_payments_household_id_accounting_period_key_idx" ON "expense_payments"("household_id", "accounting_period_key");
