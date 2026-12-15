-- AlterTable
ALTER TABLE `customer_reference_records` ADD COLUMN `blocked_at` DATETIME(3) NULL,
    ADD COLUMN `blocked_by` INTEGER NULL,
    ADD COLUMN `blocked_reason` VARCHAR(255) NULL;
