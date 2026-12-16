ALTER TABLE `customer_reference_records` ADD COLUMN `bonus_count` INTEGER NOT NULL DEFAULT 0, ADD COLUMN `bonus_last_at` DATETIME(3) NULL;
CREATE INDEX `customer_reference_records_points_idx` ON `customer_reference_records`(`points`);
CREATE INDEX `customer_reference_records_total_spent_idx` ON `customer_reference_records`(`total_spent`);
