-- AlterTable
ALTER TABLE `drivers` ADD COLUMN `sheet_url` VARCHAR(500) NULL,
    ADD COLUMN `sheet_hash` VARCHAR(64) NULL,
    ADD COLUMN `sheet_checked_at` DATETIME(3) NULL,
    ADD COLUMN `sheet_changed_at` DATETIME(3) NULL,
    ADD COLUMN `sheet_error` VARCHAR(500) NULL,
    ADD COLUMN `sheet_unmatched` JSON NULL;
