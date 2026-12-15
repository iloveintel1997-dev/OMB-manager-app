-- AlterTable
ALTER TABLE `delivery_jobs` ADD COLUMN `suggested_driver_id` INTEGER NULL,
    ADD COLUMN `suggestion_reason` VARCHAR(255) NULL,
    ADD COLUMN `zone_id` INTEGER NULL;

-- CreateTable
CREATE TABLE `delivery_zones` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(80) NOT NULL,
    `postcode_prefixes` JSON NOT NULL,
    `cities` JSON NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `delivery_zones_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_zones` (
    `driver_id` INTEGER NOT NULL,
    `zone_id` INTEGER NOT NULL,
    `is_primary` BOOLEAN NOT NULL DEFAULT false,

    INDEX `driver_zones_zone_id_idx`(`zone_id`),
    PRIMARY KEY (`driver_id`, `zone_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `delivery_jobs` ADD CONSTRAINT `delivery_jobs_zone_id_fkey` FOREIGN KEY (`zone_id`) REFERENCES `delivery_zones`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_jobs` ADD CONSTRAINT `delivery_jobs_suggested_driver_id_fkey` FOREIGN KEY (`suggested_driver_id`) REFERENCES `drivers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_zones` ADD CONSTRAINT `driver_zones_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_zones` ADD CONSTRAINT `driver_zones_zone_id_fkey` FOREIGN KEY (`zone_id`) REFERENCES `delivery_zones`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
