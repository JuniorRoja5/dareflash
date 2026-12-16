-- PDC (16 dic): la huella del documento de identidad. "Una persona, una cuenta viva" para participar
-- con premio y cobrar. Solo la huella (HMAC): ni numero, ni tipo, ni pais del documento.
-- `huellaViva` es la duena (UNIQUE): NULL en las cuentas borradas y en las que llegaron tarde.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `identidadDuplicadaEn` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `DocumentoHuella` (
    `id` VARCHAR(191) NOT NULL,
    `huella` CHAR(64) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `huellaViva` CHAR(64) NULL,
    `verificacionId` VARCHAR(191) NULL,
    `creadaEn` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `DocumentoHuella_huellaViva_key`(`huellaViva`),
    INDEX `DocumentoHuella_userId_idx`(`userId`),
    INDEX `DocumentoHuella_verificacionId_idx`(`verificacionId`),
    UNIQUE INDEX `DocumentoHuella_huella_userId_key`(`huella`, `userId`),
    PRIMARY KEY (`id`),
    -- La duena solo puede ser la propia huella: nunca la de otro documento.
    CONSTRAINT `DocumentoHuella_viva_es_la_huella` CHECK (`huellaViva` IS NULL OR `huellaViva` = `huella`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `DocumentoHuella` ADD CONSTRAINT `DocumentoHuella_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
