-- CreateTable
CREATE TABLE `manual_sales` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `idempotency_key` VARCHAR(80) NOT NULL,
    `status` ENUM('ACTIVE', 'VOIDED') NOT NULL DEFAULT 'ACTIVE',
    `channel` VARCHAR(40) NULL,
    `customer_name` VARCHAR(120) NULL,
    `customer_phone` VARCHAR(40) NULL,
    `address` VARCHAR(255) NULL,
    `note` VARCHAR(500) NULL,
    `total` DECIMAL(12, 2) NOT NULL,
    `cost_total` DECIMAL(12, 2) NULL,
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `voided_by` INTEGER NULL,
    `voided_at` DATETIME(3) NULL,
    `void_reason` VARCHAR(255) NULL,

    UNIQUE INDEX `manual_sales_idempotency_key_key`(`idempotency_key`),
    INDEX `manual_sales_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `manual_sale_lines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sale_id` INTEGER NOT NULL,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `name` VARCHAR(255) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `grams` DECIMAL(10, 1) NULL,
    `unit_price` DECIMAL(12, 2) NOT NULL,
    `line_total` DECIMAL(12, 2) NOT NULL,
    `unit_cost` DECIMAL(12, 4) NULL,
    `stock_delta` INTEGER NOT NULL,

    INDEX `manual_sale_lines_sale_id_idx`(`sale_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `manual_sale_lines` ADD CONSTRAINT `manual_sale_lines_sale_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `manual_sales`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
