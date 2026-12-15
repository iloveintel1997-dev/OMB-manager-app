-- CreateTable
CREATE TABLE `driver_custom_lines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `holder_driver_id` INTEGER NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `size` VARCHAR(40) NOT NULL,
    `quantity` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `dcl_holder_name_size`(`holder_driver_id`, `name`, `size`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
