-- Taking a cover back waits for both people, in the same table as covers others propose (PD-IPA-16).
-- Empty for every existing proposal. Covers taken back earlier stay taken back.
ALTER TABLE "cover_proposals" ADD COLUMN "reverses_cover_id" TEXT REFERENCES "coverage_attributions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "cover_proposals_reverses_cover_id_status_idx" ON "cover_proposals"("reverses_cover_id", "status");
