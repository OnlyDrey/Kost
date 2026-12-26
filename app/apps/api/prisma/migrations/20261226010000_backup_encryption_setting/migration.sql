-- AlterTable
-- Existing installations keep unencrypted backups until an administrator turns this on (PD-16).
ALTER TABLE "household_settings" ADD COLUMN "backup_encryption_enabled" BOOLEAN NOT NULL DEFAULT false;
