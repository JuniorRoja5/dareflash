-- PV2 (corrección del 5 dic): cuándo sincronizó el job cada verificación por última vez.
--
-- ADITIVA: una columna NULL y un índice. NULL = nunca sincronizada, que es la verdad para las filas de
-- hoy (y el barrido las coge primero). El código anterior no la lee ni la escribe.
--
-- POR QUÉ: el barrido de reconciliación cogía un lote ordenado por antigüedad. Con 50 filas atascadas que
-- nunca se resuelven (p. ej. un workflow mal configurado), acaparaban el lote para siempre: se consultaban
-- a Didit cada 15 min y las de revisión o las decididas sin borrar no se encolaban nunca. Con esta columna
-- cada categoría rota por la que lleva más tiempo sin sincronizar y no repite dentro de su cadencia.
--
-- EL ÍNDICE sirve la consulta del barrido por categoría: igualdades en `estado` y `purgadaEn`, orden y
-- corte por `sincronizadaEn`.

-- AlterTable
ALTER TABLE `VerificacionIdentidad` ADD COLUMN `sincronizadaEn` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `VerificacionIdentidad_estado_purgadaEn_sincronizadaEn_idx` ON `VerificacionIdentidad`(`estado`, `purgadaEn`, `sincronizadaEn`);
