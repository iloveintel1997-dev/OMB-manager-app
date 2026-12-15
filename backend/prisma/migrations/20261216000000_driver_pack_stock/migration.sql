-- AlterTable
ALTER TABLE `drivers` ADD COLUMN `stock_holder_id` INTEGER NULL;

-- CreateTable
CREATE TABLE `driver_pack_movements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `holder_driver_id` INTEGER NOT NULL,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `type` ENUM('ADD', 'REMOVE', 'COUNT', 'SALE', 'SALE_REVERSAL', 'CLEAR') NOT NULL,
    `quantity_delta` INTEGER NOT NULL,
    `reference` VARCHAR(160) NOT NULL,
    `actor_user_id` INTEGER NULL,
    `note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `driver_pack_movements_reference_key`(`reference`),
    INDEX `dpm_holder_line_idx`(`holder_driver_id`, `wc_product_id`, `wc_variation_id`),
    INDEX `dpm_holder_created_idx`(`holder_driver_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
