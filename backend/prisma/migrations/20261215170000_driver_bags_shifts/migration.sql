-- AlterTable
ALTER TABLE `manual_sales` ADD COLUMN `driver_id` INTEGER NULL,
    ADD COLUMN `payment_method` VARCHAR(20) NULL;

-- CreateIndex
CREATE INDEX `manual_sales_driver_id_created_at_idx` ON `manual_sales`(`driver_id`, `created_at`);

-- CreateTable
CREATE TABLE `driver_stock_movements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `inventory_item_id` INTEGER NOT NULL,
    `type` ENUM('LOAD', 'RETURN', 'SALE', 'SALE_REVERSAL', 'COUNT_FIX') NOT NULL,
    `quantity_delta` INTEGER NOT NULL,
    `reference` VARCHAR(160) NOT NULL,
    `actor_user_id` INTEGER NULL,
    `note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `driver_stock_movements_reference_key`(`reference`),
    INDEX `driver_stock_movements_driver_id_inventory_item_id_idx`(`driver_id`, `inventory_item_id`),
    INDEX `driver_stock_movements_driver_id_created_at_idx`(`driver_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_shifts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `closed_at` DATETIME(3) NOT NULL,
    `closed_by` INTEGER NOT NULL,
    `delivered_count` INTEGER NOT NULL,
    `failed_count` INTEGER NOT NULL,
    `cash_expected` DECIMAL(12, 2) NOT NULL,
    `emt_expected` DECIMAL(12, 2) NOT NULL,
    `other_expected` DECIMAL(12, 2) NOT NULL,
    `cash_received` DECIMAL(12, 2) NULL,
    `stock_returned` BOOLEAN NOT NULL DEFAULT false,
    `note` VARCHAR(255) NULL,
    `summary` JSON NULL,

    INDEX `driver_shifts_driver_id_closed_at_idx`(`driver_id`, `closed_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
