-- Phone / message orders can wait for the driver: stock comes off when it is marked delivered.
ALTER TABLE `manual_sales` MODIFY `status` ENUM('ACTIVE', 'VOIDED', 'PENDING') NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE `manual_sales` ADD COLUMN `delivered_at` DATETIME(3) NULL;
