-- PRC: los descuadres de saldo que confirma la reconciliación diaria (`LEDGER_RECONCILE`).
--
-- SE PUEDE VOLVER A LANZAR: es UNA sentencia (`CREATE TABLE IF NOT EXISTS`) con sus índices y sus CHECK
-- dentro. MariaDB no deshace el DDL, pero aquí no hay un «a medias»: o la tabla está, entera, o no.
--
-- Los tres catálogos comparan en BINARIO (`utf8mb4_bin`, como todos desde la PCK): la app compara exacto, y
-- un 'user' que entrara por la colación de la tabla no lo reconocería nadie.
CREATE TABLE IF NOT EXISTS `DescuadreSaldo` (
    `id` VARCHAR(191) NOT NULL,
    `tipoCuenta` VARCHAR(16) NOT NULL,
    `cuentaId` VARCHAR(191) NOT NULL,
    `saldo` VARCHAR(16) NOT NULL,
    `motivo` VARCHAR(16) NOT NULL,
    `valorGuardado` BIGINT NULL,
    `sumaLedger` BIGINT NULL,
    `detalle` VARCHAR(191) NULL,
    `claveAbierta` VARCHAR(191) NULL,
    `detectadoEn` DATETIME(3) NOT NULL,
    `resueltoEn` DATETIME(3) NULL,

    UNIQUE INDEX `DescuadreSaldo_claveAbierta_key`(`claveAbierta`),
    INDEX `DescuadreSaldo_tipoCuenta_cuentaId_resueltoEn_idx`(`tipoCuenta`, `cuentaId`, `resueltoEn`),
    INDEX `DescuadreSaldo_resueltoEn_detectadoEn_id_idx`(`resueltoEn`, `detectadoEn`, `id`),
    INDEX `DescuadreSaldo_resueltoEn_id_idx`(`resueltoEn`, `id`),
    PRIMARY KEY (`id`),

    CONSTRAINT `DescuadreSaldo_tipoCuenta_catalogo`
        CHECK (`tipoCuenta` COLLATE utf8mb4_bin IN ('USER', 'EMPRESA')),
    CONSTRAINT `DescuadreSaldo_saldo_catalogo`
        CHECK (`saldo` COLLATE utf8mb4_bin IN ('PUNTOS', 'MONEDERO', 'BOOST', 'CREDITOS')),
    CONSTRAINT `DescuadreSaldo_motivo_catalogo`
        CHECK (`motivo` COLLATE utf8mb4_bin IN ('DESCUADRE', 'NEGATIVO', 'MONEDA', 'SIN_CUENTA'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
