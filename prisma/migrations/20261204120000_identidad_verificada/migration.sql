-- PV1: la identidad verificada (Didit). La puerta de participar en retos con premio y de cobrar.
--
-- ADITIVA A PROPÓSITO: cuatro columnas NULL en `User` y una tabla nueva, sin DEFAULT ni relleno. NULL
-- es la verdad para todas las cuentas de hoy (nadie se ha verificado), y no se deduce de ningún
-- sitio. El código anterior arranca igual sobre esta base: no lee nada de esto, y una vuelta atrás no
-- tiene que deshacer nada. Nadie escribe estas columnas ni la tabla hasta la PV2.
--
-- NI UN DATO DEL DOCUMENTO: ni número, ni fecha de nacimiento del documento, ni fotos, ni URLs. De
-- Didit se guarda el id de su sesión, su estado y cuándo pasó cada cosa; del documento, solo el nombre
-- (cifrado) y, si dice que es menor, CUÁNDO se supo. Lo vigila `tests/identidad-esquema`.
--
-- LOS CHECK repiten en la BD los catálogos cerrados de `config/constants` (`VALORES_ESTADO_VERIFICACION`
-- y `VALORES_ENTORNO_DIDIT`): un valor fuera de ellos no entra ni por la app ni por un UPDATE a mano.
-- Prisma no modela los CHECK, así que no los ve ni los cuenta como deriva. `identidad-esquema` exige
-- que el CHECK y la constante digan lo mismo; si un catálogo crece, el CHECK se cambia en su migración.
--
-- EL CICLO DE CLAVES (User -> su aprobación, aprobación -> su User) es a propósito: `User` apunta a la
-- fila que lo habilita. Esa clave es `ON DELETE SET NULL`: si la fila desaparece, la cuenta deja de
-- estar habilitada (falla cerrada) en vez de impedir el borrado o quedarse apuntando a nada.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `identidadAprobadaEntorno` VARCHAR(8) NULL,
    ADD COLUMN `identidadAprobadaId` VARCHAR(191) NULL,
    ADD COLUMN `identidadMenorEn` DATETIME(3) NULL,
    ADD COLUMN `nombreVerificadoCifrado` TEXT NULL;

-- CreateTable
CREATE TABLE `VerificacionIdentidad` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `diditSessionId` VARCHAR(64) NOT NULL,
    `entorno` VARCHAR(8) NOT NULL,
    `estado` VARCHAR(24) NOT NULL,
    `creadaEn` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `estadoEn` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `decididaEn` DATETIME(3) NULL,
    `purgadaEn` DATETIME(3) NULL,
    `siguiente` VARCHAR(512) NULL,

    UNIQUE INDEX `VerificacionIdentidad_diditSessionId_key`(`diditSessionId`),
    INDEX `VerificacionIdentidad_userId_creadaEn_idx`(`userId`, `creadaEn`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `User_identidadAprobadaId_key` ON `User`(`identidadAprobadaId`);

-- AddForeignKey
ALTER TABLE `User` ADD CONSTRAINT `User_identidadAprobadaId_fkey` FOREIGN KEY (`identidadAprobadaId`) REFERENCES `VerificacionIdentidad`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VerificacionIdentidad` ADD CONSTRAINT `VerificacionIdentidad_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Los catálogos cerrados (ver la cabecera).
ALTER TABLE `VerificacionIdentidad` ADD CONSTRAINT `VerificacionIdentidad_estado_catalogo` CHECK (`estado` IN ('CREADA', 'EN_CURSO', 'EN_REVISION', 'REENVIADA', 'APROBADA', 'RECHAZADA', 'CADUCADA', 'ABANDONADA', 'DOCUMENTO_CADUCADO'));
ALTER TABLE `VerificacionIdentidad` ADD CONSTRAINT `VerificacionIdentidad_entorno_catalogo` CHECK (`entorno` IN ('live', 'sandbox'));
ALTER TABLE `User` ADD CONSTRAINT `User_identidadAprobadaEntorno_catalogo` CHECK (`identidadAprobadaEntorno` IS NULL OR `identidadAprobadaEntorno` IN ('live', 'sandbox'));
-- (Que la aprobación y su entorno vayan juntos NO puede ser un CHECK: MariaDB no deja que un CHECK use
-- una columna con acción referencial, y `identidadAprobadaId` la tiene, `ON DELETE SET NULL`. Lo hace
-- la puerta, que trata una aprobación sin entorno como no habilitada, y quien las escriba en la PV2.)
