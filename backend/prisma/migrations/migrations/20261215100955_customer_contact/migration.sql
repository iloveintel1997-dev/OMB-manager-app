-- AlterTable
ALTER TABLE `customer_reference_records` ADD COLUMN `city` VARCHAR(120) NULL,
    ADD COLUMN `email` VARCHAR(191) NULL,
    ADD COLUMN `phone` VARCHAR(40) NULL,
    ADD COLUMN `points` INTEGER NULL,
    ADD COLUMN `registered_at` DATETIME(3) NULL;
