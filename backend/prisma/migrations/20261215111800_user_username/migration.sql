-- AlterTable
ALTER TABLE `users` ADD COLUMN `username` VARCHAR(60) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `users_username_key` ON `users`(`username`);
