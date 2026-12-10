-- PCK2 6/9 · BOOST.
--
-- La moneda y el motivo de un movimiento de Boost. SIN normalizar (ledger de solo inserción).
-- LA MONEDA VA EN MAYÚSCULAS: la compra escribe la del catálogo (`DEFAULT_CURRENCY`) después de
-- contrastarla con la de Stripe, que llega en minúsculas; así desde la primera compra (c043cf1). Ver
-- `MONEDAS_BOOST`. Los demás movimientos no mueven dinero: NULL.
--
-- Todos en BINARIO (`COLLATE utf8mb4_bin`): las columnas son `utf8mb4_unicode_ci` y sin él un CHECK deja
-- entrar el valor en otra capitalización (PCK). Cada lista sale de su constante y `catalogos-exactos` ata
-- el CHECK en vigor a ella. La normalización solo toca valores DEL CATÁLOGO escritos con otras
-- mayúsculas; cualquier otro valor se queda como está y hace fallar el ALTER (la SELECT previa lo dice).
--
-- SE PUEDE VOLVER A LANZAR. MariaDB no deshace el DDL: si esta migración falla a medias, los CHECK que ya
-- había puesto se quedan y Prisma la marca como fallida. Por eso cada ADD CONSTRAINT va precedido de su
-- DROP CONSTRAINT IF EXISTS, y cada UPDATE solo toca filas que aún no están normalizadas (relanzarla no
-- cambia nada más). Qué hacer si falla en producción: README, «Si una migración falla en producción».

-- 1. Los CHECK.
ALTER TABLE `BoostLedger` DROP CONSTRAINT IF EXISTS `BoostLedger_currency_catalogo`;
ALTER TABLE `BoostLedger` ADD CONSTRAINT `BoostLedger_currency_catalogo` CHECK (`currency` IS NULL OR `currency` COLLATE utf8mb4_bin IN ('USD'));
ALTER TABLE `BoostLedger` DROP CONSTRAINT IF EXISTS `BoostLedger_reason_catalogo`;
ALTER TABLE `BoostLedger` ADD CONSTRAINT `BoostLedger_reason_catalogo` CHECK (`reason` COLLATE utf8mb4_bin IN ('PURCHASE', 'VIP_WEEKLY', 'ACTIVATION', 'REFUND', 'ADMIN_ADJUST'));
