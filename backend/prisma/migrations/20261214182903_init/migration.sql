-- CreateTable
CREATE TABLE `users` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `email` VARCHAR(191) NOT NULL,
    `display_name` VARCHAR(120) NOT NULL,
    `phone` VARCHAR(40) NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `status` ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `must_change_password` BOOLEAN NOT NULL DEFAULT false,
    `failed_login_count` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,
    `last_login_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `roles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(255) NULL,
    `is_system` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `roles_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `permissions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(80) NOT NULL,
    `description` VARCHAR(255) NULL,

    UNIQUE INDEX `permissions_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `role_permissions` (
    `role_id` INTEGER NOT NULL,
    `permission_id` INTEGER NOT NULL,

    PRIMARY KEY (`role_id`, `permission_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_roles` (
    `user_id` INTEGER NOT NULL,
    `role_id` INTEGER NOT NULL,
    `granted_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`user_id`, `role_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_sessions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `family_id` CHAR(36) NOT NULL,
    `refresh_token_hash` CHAR(64) NOT NULL,
    `device_name` VARCHAR(120) NULL,
    `ip_address` VARCHAR(64) NULL,
    `user_agent` VARCHAR(255) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `used_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,
    `revoked_reason` VARCHAR(60) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `user_sessions_refresh_token_hash_key`(`refresh_token_hash`),
    INDEX `user_sessions_user_id_idx`(`user_id`),
    INDEX `user_sessions_family_id_idx`(`family_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `actor_user_id` INTEGER NULL,
    `action` VARCHAR(80) NOT NULL,
    `entity_type` VARCHAR(60) NOT NULL,
    `entity_id` VARCHAR(64) NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `ip_address` VARCHAR(64) NULL,
    `request_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `audit_logs_actor_user_id_created_at_idx`(`actor_user_id`, `created_at`),
    INDEX `audit_logs_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `idempotency_keys` (
    `key` VARCHAR(80) NOT NULL,
    `user_id` INTEGER NULL,
    `scope` VARCHAR(60) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `response_code` INTEGER NULL,
    `response_body` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expires_at` DATETIME(3) NOT NULL,

    INDEX `idempotency_keys_expires_at_idx`(`expires_at`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `drivers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NULL,
    `name` VARCHAR(120) NOT NULL,
    `phone` VARCHAR(40) NULL,
    `email` VARCHAR(191) NULL,
    `employment_status` ENUM('ACTIVE', 'INACTIVE', 'SUSPENDED', 'TERMINATED') NOT NULL DEFAULT 'ACTIVE',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `drivers_user_id_key`(`user_id`),
    INDEX `drivers_employment_status_idx`(`employment_status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_profiles` (
    `driver_id` INTEGER NOT NULL,
    `photo_path` VARCHAR(255) NULL,
    `assigned_area` VARCHAR(120) NULL,
    `license_expiry` DATE NULL,
    `notes` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`driver_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_vehicles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `description` VARCHAR(120) NOT NULL,
    `plate` VARCHAR(20) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `driver_vehicles_driver_id_idx`(`driver_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_availability` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `starts_at` DATETIME(3) NOT NULL,
    `ends_at` DATETIME(3) NOT NULL,
    `note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `driver_availability_driver_id_starts_at_idx`(`driver_id`, `starts_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_assignments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `delivery_job_id` INTEGER NOT NULL,
    `assigned_by` INTEGER NULL,
    `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `unassigned_at` DATETIME(3) NULL,
    `reason` VARCHAR(255) NULL,

    INDEX `driver_assignments_driver_id_unassigned_at_idx`(`driver_id`, `unassigned_at`),
    INDEX `driver_assignments_delivery_job_id_idx`(`delivery_job_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_delivery_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `delivery_job_id` INTEGER NOT NULL,
    `outcome` ENUM('READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'RETURNED', 'CANCELLED') NOT NULL,
    `completed_at` DATETIME(3) NOT NULL,
    `duration_min` INTEGER NULL,

    INDEX `driver_delivery_history_driver_id_completed_at_idx`(`driver_id`, `completed_at`),
    UNIQUE INDEX `driver_delivery_history_driver_id_delivery_job_id_key`(`driver_id`, `delivery_job_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_compensation` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `type` ENUM('PER_DELIVERY', 'HOURLY', 'FLAT', 'BONUS', 'DEDUCTION') NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `delivery_job_id` INTEGER NULL,
    `period_date` DATE NOT NULL,
    `note` VARCHAR(255) NULL,
    `driver_payment_id` INTEGER NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `driver_compensation_driver_id_period_date_idx`(`driver_id`, `period_date`),
    UNIQUE INDEX `driver_compensation_driver_id_delivery_job_id_type_key`(`driver_id`, `delivery_job_id`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `orders_cache` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_order_id` INTEGER NOT NULL,
    `wc_order_number` VARCHAR(40) NOT NULL,
    `wc_customer_id` INTEGER NULL,
    `customer_ref_id` INTEGER NULL,
    `status` VARCHAR(40) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `prices_include_tax` BOOLEAN NOT NULL,
    `subtotal` DECIMAL(12, 2) NOT NULL,
    `discount_total` DECIMAL(12, 2) NOT NULL,
    `shipping_total` DECIMAL(12, 2) NOT NULL,
    `fee_total` DECIMAL(12, 2) NOT NULL,
    `tax_total` DECIMAL(12, 2) NOT NULL,
    `refund_total` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `total` DECIMAL(12, 2) NOT NULL,
    `payment_method` VARCHAR(60) NULL,
    `payment_method_title` VARCHAR(120) NULL,
    `date_paid` DATETIME(3) NULL,
    `date_created` DATETIME(3) NOT NULL,
    `date_modified` DATETIME(3) NOT NULL,
    `date_completed` DATETIME(3) NULL,
    `customer_name` VARCHAR(160) NULL,
    `customer_phone` VARCHAR(40) NULL,
    `customer_email` VARCHAR(191) NULL,
    `delivery_address` JSON NULL,
    `customer_note` TEXT NULL,
    `shipping_method` VARCHAR(120) NULL,
    `coupon_codes` JSON NULL,
    `raw_hash` CHAR(64) NOT NULL,
    `synced_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `orders_cache_wc_order_id_key`(`wc_order_id`),
    INDEX `orders_cache_status_date_created_idx`(`status`, `date_created`),
    INDEX `orders_cache_date_created_idx`(`date_created`),
    INDEX `orders_cache_wc_customer_id_idx`(`wc_customer_id`),
    INDEX `orders_cache_date_modified_idx`(`date_modified`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_items_cache` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `wc_line_item_id` INTEGER NOT NULL,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `name` VARCHAR(255) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `subtotal` DECIMAL(12, 2) NOT NULL,
    `total` DECIMAL(12, 2) NOT NULL,
    `total_tax` DECIMAL(12, 2) NOT NULL,
    `is_bundle_container` BOOLEAN NOT NULL DEFAULT false,
    `parent_line_item_id` INTEGER NULL,
    `attributes` JSON NULL,

    UNIQUE INDEX `order_items_cache_wc_line_item_id_key`(`wc_line_item_id`),
    INDEX `order_items_cache_order_id_idx`(`order_id`),
    INDEX `order_items_cache_wc_product_id_wc_variation_id_idx`(`wc_product_id`, `wc_variation_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_status_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `from_status` VARCHAR(40) NULL,
    `to_status` VARCHAR(40) NOT NULL,
    `source` ENUM('WOOCOMMERCE', 'BUSINESS_MANAGER') NOT NULL,
    `actor_user_id` INTEGER NULL,
    `changed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `order_status_history_order_id_changed_at_idx`(`order_id`, `changed_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_notes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `author_user_id` INTEGER NULL,
    `body` TEXT NOT NULL,
    `is_internal` BOOLEAN NOT NULL DEFAULT true,
    `wc_note_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `order_notes_wc_note_id_key`(`wc_note_id`),
    INDEX `order_notes_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_jobs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `status` ENUM('READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'RETURNED', 'CANCELLED') NOT NULL DEFAULT 'READY',
    `driver_id` INTEGER NULL,
    `scheduled_for` DATETIME(3) NULL,
    `instructions` TEXT NULL,
    `id_verified` BOOLEAN NOT NULL DEFAULT false,
    `proof_photo_path` VARCHAR(255) NULL,
    `failure_reason` VARCHAR(255) NULL,
    `delivered_at` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `delivery_jobs_order_id_key`(`order_id`),
    INDEX `delivery_jobs_driver_id_status_idx`(`driver_id`, `status`),
    INDEX `delivery_jobs_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `delivery_job_id` INTEGER NOT NULL,
    `from_status` ENUM('READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'RETURNED', 'CANCELLED') NULL,
    `to_status` ENUM('READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'RETURNED', 'CANCELLED') NOT NULL,
    `actor_user_id` INTEGER NULL,
    `note` VARCHAR(500) NULL,
    `operation_id` VARCHAR(80) NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `recorded_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `delivery_events_operation_id_key`(`operation_id`),
    INDEX `delivery_events_delivery_job_id_occurred_at_idx`(`delivery_job_id`, `occurred_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_locations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `delivery_job_id` INTEGER NOT NULL,
    `driver_id` INTEGER NOT NULL,
    `lat` DECIMAL(9, 6) NOT NULL,
    `lng` DECIMAL(9, 6) NOT NULL,
    `accuracy_m` INTEGER NULL,
    `recorded_at` DATETIME(3) NOT NULL,

    INDEX `delivery_locations_delivery_job_id_recorded_at_idx`(`delivery_job_id`, `recorded_at`),
    INDEX `delivery_locations_recorded_at_idx`(`recorded_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_reference_records` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_customer_id` INTEGER NULL,
    `email_hash` CHAR(64) NOT NULL,
    `display_name` VARCHAR(160) NULL,
    `first_order_at` DATETIME(3) NULL,
    `last_order_at` DATETIME(3) NULL,
    `order_count` INTEGER NOT NULL DEFAULT 0,
    `total_spent` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `synced_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `customer_reference_records_wc_customer_id_key`(`wc_customer_id`),
    UNIQUE INDEX `customer_reference_records_email_hash_key`(`email_hash`),
    INDEX `customer_reference_records_last_order_at_idx`(`last_order_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_notes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `author_user_id` INTEGER NULL,
    `body` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_notes_customer_id_idx`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_segments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `rule` JSON NULL,

    UNIQUE INDEX `customer_segments_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_segment_members` (
    `segment_id` INTEGER NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `computed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`segment_id`, `customer_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `products_cache` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_product_id` INTEGER NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `slug` VARCHAR(200) NOT NULL,
    `type` VARCHAR(40) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `sku` VARCHAR(100) NULL,
    `price` DECIMAL(12, 2) NULL,
    `regular_price` DECIMAL(12, 2) NULL,
    `manage_stock` BOOLEAN NOT NULL,
    `stock_quantity` INTEGER NULL,
    `stock_status` VARCHAR(20) NOT NULL,
    `image_url` VARCHAR(500) NULL,
    `categories` JSON NULL,
    `date_modified` DATETIME(3) NOT NULL,
    `synced_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `products_cache_wc_product_id_key`(`wc_product_id`),
    INDEX `products_cache_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_variations_cache` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_variation_id` INTEGER NOT NULL,
    `wc_product_id` INTEGER NOT NULL,
    `product_id` INTEGER NOT NULL,
    `sku` VARCHAR(100) NULL,
    `attributes` JSON NOT NULL,
    `label` VARCHAR(255) NOT NULL,
    `price` DECIMAL(12, 2) NULL,
    `regular_price` DECIMAL(12, 2) NULL,
    `manage_stock` BOOLEAN NOT NULL,
    `stock_quantity` INTEGER NULL,
    `stock_status` VARCHAR(20) NOT NULL,
    `date_modified` DATETIME(3) NOT NULL,
    `synced_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `product_variations_cache_wc_variation_id_key`(`wc_variation_id`),
    INDEX `product_variations_cache_wc_product_id_idx`(`wc_product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_cost_history` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `unit_cost` DECIMAL(12, 4) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `effective_from` DATETIME(3) NOT NULL,
    `supplier_id` INTEGER NULL,
    `note` VARCHAR(255) NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `product_cost_history_wc_product_id_wc_variation_id_effective_idx`(`wc_product_id`, `wc_variation_id`, `effective_from`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `internal_sku` VARCHAR(100) NULL,
    `label` VARCHAR(255) NOT NULL,
    `on_hand` INTEGER NOT NULL DEFAULT 0,
    `low_stock_threshold` INTEGER NOT NULL DEFAULT 2,
    `is_tracked` BOOLEAN NOT NULL DEFAULT true,
    `version` INTEGER NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `inventory_items_internal_sku_key`(`internal_sku`),
    UNIQUE INDEX `inventory_items_wc_product_id_wc_variation_id_key`(`wc_product_id`, `wc_variation_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_movements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `inventory_item_id` INTEGER NOT NULL,
    `type` ENUM('OPENING_BALANCE', 'PURCHASE_RECEIPT', 'SALE', 'SALE_REVERSAL', 'ADJUSTMENT', 'DAMAGE', 'CUSTOMER_RETURN', 'RECONCILIATION') NOT NULL,
    `quantity_delta` INTEGER NOT NULL,
    `balance_after` INTEGER NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `unit_cost` DECIMAL(12, 4) NULL,
    `actor_user_id` INTEGER NULL,
    `note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `inventory_movements_inventory_item_id_created_at_idx`(`inventory_item_id`, `created_at`),
    UNIQUE INDEX `inventory_movements_type_reference_key`(`type`, `reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stock_adjustments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `idempotency_key` VARCHAR(80) NOT NULL,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `quantity_delta` INTEGER NOT NULL,
    `reason` VARCHAR(40) NOT NULL,
    `note` VARCHAR(255) NULL,
    `status` ENUM('PENDING', 'APPLIED', 'REJECTED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `push_to_woo` BOOLEAN NOT NULL DEFAULT false,
    `woo_verified_value` VARCHAR(40) NULL,
    `requested_by` INTEGER NOT NULL,
    `approved_by` INTEGER NULL,
    `error` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `applied_at` DATETIME(3) NULL,

    UNIQUE INDEX `stock_adjustments_idempotency_key_key`(`idempotency_key`),
    INDEX `stock_adjustments_wc_product_id_wc_variation_id_idx`(`wc_product_id`, `wc_variation_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stock_reconciliation_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `ledger_on_hand` INTEGER NOT NULL,
    `woo_stock_status` VARCHAR(20) NOT NULL,
    `woo_quantity` INTEGER NULL,
    `mismatch` BOOLEAN NOT NULL,
    `resolution` VARCHAR(255) NULL,
    `run_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `stock_reconciliation_logs_run_id_idx`(`run_id`),
    INDEX `stock_reconciliation_logs_mismatch_created_at_idx`(`mismatch`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `financial_transactions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `direction` ENUM('INFLOW', 'OUTFLOW') NOT NULL,
    `category` VARCHAR(60) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `occurred_at` DATETIME(3) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `description` VARCHAR(255) NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `financial_transactions_reference_key`(`reference`),
    INDEX `financial_transactions_occurred_at_idx`(`occurred_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `expense_categories` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `is_operating` BOOLEAN NOT NULL DEFAULT true,
    `is_active` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `expense_categories_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `expenses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `amount` DECIMAL(12, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `expense_date` DATE NOT NULL,
    `category_id` INTEGER NOT NULL,
    `description` VARCHAR(255) NOT NULL,
    `payment_method` VARCHAR(40) NOT NULL,
    `receipt_path` VARCHAR(255) NULL,
    `supplier_id` INTEGER NULL,
    `created_by` INTEGER NOT NULL,
    `recurring_rule` VARCHAR(40) NULL,
    `recurring_parent_id` INTEGER NULL,
    `voided_at` DATETIME(3) NULL,
    `void_reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `expenses_expense_date_idx`(`expense_date`),
    INDEX `expenses_category_id_expense_date_idx`(`category_id`, `expense_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `driver_payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `driver_id` INTEGER NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `period_start` DATE NOT NULL,
    `period_end` DATE NOT NULL,
    `paid_at` DATETIME(3) NOT NULL,
    `method` VARCHAR(40) NOT NULL,
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `driver_payments_driver_id_paid_at_idx`(`driver_id`, `paid_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `purchase_costs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `purchase_order_item_id` INTEGER NOT NULL,
    `unit_cost` DECIMAL(12, 4) NOT NULL,
    `freight_allocated` DECIMAL(12, 4) NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `purchase_costs_purchase_order_item_id_key`(`purchase_order_item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_profit_snapshots` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `net_product_revenue` DECIMAL(12, 2) NOT NULL,
    `shipping_revenue` DECIMAL(12, 2) NOT NULL,
    `tax_collected` DECIMAL(12, 2) NOT NULL,
    `refunds` DECIMAL(12, 2) NOT NULL,
    `cogs` DECIMAL(12, 2) NOT NULL,
    `gross_profit` DECIMAL(12, 2) NOT NULL,
    `missing_cost_lines` INTEGER NOT NULL DEFAULT 0,
    `cost_basis` JSON NOT NULL,
    `method` VARCHAR(40) NOT NULL,
    `snapshot_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `order_profit_snapshots_order_id_key`(`order_id`),
    INDEX `order_profit_snapshots_snapshot_at_idx`(`snapshot_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_reconciliation` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `expected_amount` DECIMAL(12, 2) NOT NULL,
    `received_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `method` VARCHAR(60) NULL,
    `status` ENUM('UNPAID', 'RECEIVED', 'PARTIAL', 'DISPUTED', 'WRITTEN_OFF') NOT NULL DEFAULT 'UNPAID',
    `received_at` DATETIME(3) NULL,
    `confirmed_by` INTEGER NULL,
    `note` VARCHAR(255) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `payment_reconciliation_order_id_key`(`order_id`),
    INDEX `payment_reconciliation_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `financial_periods` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `label` VARCHAR(40) NOT NULL,
    `closed_at` DATETIME(3) NULL,
    `closed_by` INTEGER NULL,

    UNIQUE INDEX `financial_periods_start_date_end_date_key`(`start_date`, `end_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `suppliers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(160) NOT NULL,
    `contact_name` VARCHAR(120) NULL,
    `phone` VARCHAR(40) NULL,
    `email` VARCHAR(191) NULL,
    `address` VARCHAR(255) NULL,
    `license_number` VARCHAR(80) NULL,
    `notes` TEXT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `purchase_orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `supplier_id` INTEGER NOT NULL,
    `reference` VARCHAR(40) NOT NULL,
    `status` ENUM('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `ordered_at` DATETIME(3) NULL,
    `expected_at` DATETIME(3) NULL,
    `invoice_number` VARCHAR(80) NULL,
    `invoice_path` VARCHAR(255) NULL,
    `freight_cost` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `purchase_orders_reference_key`(`reference`),
    INDEX `purchase_orders_supplier_id_status_idx`(`supplier_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `purchase_order_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `purchase_order_id` INTEGER NOT NULL,
    `wc_product_id` INTEGER NOT NULL,
    `wc_variation_id` INTEGER NOT NULL DEFAULT 0,
    `quantity_ordered` INTEGER NOT NULL,
    `quantity_received` INTEGER NOT NULL DEFAULT 0,
    `unit_cost` DECIMAL(12, 4) NOT NULL,

    INDEX `purchase_order_items_purchase_order_id_idx`(`purchase_order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `supplier_id` INTEGER NOT NULL,
    `purchase_order_id` INTEGER NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `paid_at` DATETIME(3) NOT NULL,
    `method` VARCHAR(40) NOT NULL,
    `reference` VARCHAR(80) NULL,
    `created_by` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `supplier_payments_supplier_id_paid_at_idx`(`supplier_id`, `paid_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `webhook_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `dedupe_key` CHAR(64) NOT NULL,
    `wc_delivery_id` VARCHAR(64) NULL,
    `wc_webhook_id` VARCHAR(32) NULL,
    `topic` VARCHAR(60) NOT NULL,
    `resource_id` INTEGER NULL,
    `payload` JSON NOT NULL,
    `status` ENUM('RECEIVED', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED', 'DEAD') NOT NULL DEFAULT 'RECEIVED',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `locked_until` DATETIME(3) NULL,
    `last_error` VARCHAR(1000) NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processed_at` DATETIME(3) NULL,

    UNIQUE INDEX `webhook_events_dedupe_key_key`(`dedupe_key`),
    INDEX `webhook_events_status_next_attempt_at_idx`(`status`, `next_attempt_at`),
    INDEX `webhook_events_topic_resource_id_idx`(`topic`, `resource_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `synchronization_jobs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `type` VARCHAR(60) NOT NULL,
    `dedupe_key` VARCHAR(120) NULL,
    `payload` JSON NOT NULL,
    `status` ENUM('PENDING', 'RUNNING', 'DONE', 'FAILED', 'DEAD') NOT NULL DEFAULT 'PENDING',
    `priority` INTEGER NOT NULL DEFAULT 5,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `max_attempts` INTEGER NOT NULL DEFAULT 8,
    `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `locked_until` DATETIME(3) NULL,
    `last_error` VARCHAR(1000) NULL,
    `created_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,

    UNIQUE INDEX `synchronization_jobs_dedupe_key_key`(`dedupe_key`),
    INDEX `synchronization_jobs_status_next_attempt_at_priority_idx`(`status`, `next_attempt_at`, `priority`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `synchronization_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `run_id` CHAR(36) NOT NULL,
    `kind` VARCHAR(40) NOT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `finished_at` DATETIME(3) NOT NULL,
    `processed` INTEGER NOT NULL DEFAULT 0,
    `succeeded` INTEGER NOT NULL DEFAULT 0,
    `failed` INTEGER NOT NULL DEFAULT 0,
    `summary` JSON NULL,

    INDEX `synchronization_logs_kind_started_at_idx`(`kind`, `started_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `synchronization_failures` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `job_id` INTEGER NULL,
    `webhook_event_id` INTEGER NULL,
    `error` VARCHAR(1000) NOT NULL,
    `attempt` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `synchronization_failures_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `synchronization_checkpoints` (
    `name` VARCHAR(60) NOT NULL,
    `value` VARCHAR(120) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_preferences` (
    `user_id` INTEGER NOT NULL,
    `event_type` VARCHAR(60) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,

    PRIMARY KEY (`user_id`, `event_type`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `device_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NOT NULL,
    `token` VARCHAR(255) NOT NULL,
    `platform` VARCHAR(20) NOT NULL DEFAULT 'android',
    `last_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `device_tokens_token_key`(`token`),
    INDEX `device_tokens_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` INTEGER NULL,
    `event_type` VARCHAR(60) NOT NULL,
    `dedupe_key` VARCHAR(120) NOT NULL,
    `title` VARCHAR(120) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `error` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `notification_logs_dedupe_key_key`(`dedupe_key`),
    INDEX `notification_logs_user_id_created_at_idx`(`user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `system_settings` (
    `key` VARCHAR(80) NOT NULL,
    `value` JSON NOT NULL,
    `updated_by` INTEGER NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `business_settings` (
    `key` VARCHAR(80) NOT NULL,
    `value` JSON NOT NULL,
    `updated_by` INTEGER NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_settings` (
    `key` VARCHAR(80) NOT NULL,
    `value` JSON NOT NULL,
    `updated_by` INTEGER NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `financial_settings` (
    `key` VARCHAR(80) NOT NULL,
    `value` JSON NOT NULL,
    `updated_by` INTEGER NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_sessions` ADD CONSTRAINT `user_sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_user_id_fkey` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `drivers` ADD CONSTRAINT `drivers_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_profiles` ADD CONSTRAINT `driver_profiles_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_vehicles` ADD CONSTRAINT `driver_vehicles_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_availability` ADD CONSTRAINT `driver_availability_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_assignments` ADD CONSTRAINT `driver_assignments_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_assignments` ADD CONSTRAINT `driver_assignments_delivery_job_id_fkey` FOREIGN KEY (`delivery_job_id`) REFERENCES `delivery_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_delivery_history` ADD CONSTRAINT `driver_delivery_history_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_compensation` ADD CONSTRAINT `driver_compensation_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_compensation` ADD CONSTRAINT `driver_compensation_driver_payment_id_fkey` FOREIGN KEY (`driver_payment_id`) REFERENCES `driver_payments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders_cache` ADD CONSTRAINT `orders_cache_customer_ref_id_fkey` FOREIGN KEY (`customer_ref_id`) REFERENCES `customer_reference_records`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_items_cache` ADD CONSTRAINT `order_items_cache_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_notes` ADD CONSTRAINT `order_notes_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_jobs` ADD CONSTRAINT `delivery_jobs_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_jobs` ADD CONSTRAINT `delivery_jobs_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_events` ADD CONSTRAINT `delivery_events_delivery_job_id_fkey` FOREIGN KEY (`delivery_job_id`) REFERENCES `delivery_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `delivery_locations` ADD CONSTRAINT `delivery_locations_delivery_job_id_fkey` FOREIGN KEY (`delivery_job_id`) REFERENCES `delivery_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_notes` ADD CONSTRAINT `customer_notes_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customer_reference_records`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_segment_members` ADD CONSTRAINT `customer_segment_members_segment_id_fkey` FOREIGN KEY (`segment_id`) REFERENCES `customer_segments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_segment_members` ADD CONSTRAINT `customer_segment_members_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customer_reference_records`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_variations_cache` ADD CONSTRAINT `product_variations_cache_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_cost_history` ADD CONSTRAINT `product_cost_history_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_inventory_item_id_fkey` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `expense_categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `driver_payments` ADD CONSTRAINT `driver_payments_driver_id_fkey` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_costs` ADD CONSTRAINT `purchase_costs_purchase_order_item_id_fkey` FOREIGN KEY (`purchase_order_item_id`) REFERENCES `purchase_order_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_profit_snapshots` ADD CONSTRAINT `order_profit_snapshots_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_reconciliation` ADD CONSTRAINT `payment_reconciliation_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders_cache`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_orders` ADD CONSTRAINT `purchase_orders_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `purchase_order_items` ADD CONSTRAINT `purchase_order_items_purchase_order_id_fkey` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `supplier_payments` ADD CONSTRAINT `supplier_payments_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `supplier_payments` ADD CONSTRAINT `supplier_payments_purchase_order_id_fkey` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `synchronization_failures` ADD CONSTRAINT `synchronization_failures_job_id_fkey` FOREIGN KEY (`job_id`) REFERENCES `synchronization_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_preferences` ADD CONSTRAINT `notification_preferences_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `device_tokens` ADD CONSTRAINT `device_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
