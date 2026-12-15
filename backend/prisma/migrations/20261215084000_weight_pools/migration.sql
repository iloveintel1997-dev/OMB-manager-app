-- AlterTable
ALTER TABLE `inventory_items` ADD COLUMN `grams_per_unit` DECIMAL(8, 2) NULL,
    ADD COLUMN `pool_item_id` INTEGER NULL,
    ADD COLUMN `unit` ENUM('UNIT', 'GRAM') NOT NULL DEFAULT 'UNIT';

-- AddForeignKey
ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_pool_item_id_fkey` FOREIGN KEY (`pool_item_id`) REFERENCES `inventory_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
