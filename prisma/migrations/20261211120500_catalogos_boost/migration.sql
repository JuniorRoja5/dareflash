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

-- 1. Los CHECK.
ALTER TABLE `BoostLedger` ADD CONSTRAINT `BoostLedger_currency_catalogo` CHECK (`currency` IS NULL OR `currency` COLLATE utf8mb4_bin IN ('USD'));
ALTER TABLE `BoostLedger` ADD CONSTRAINT `BoostLedger_reason_catalogo` CHECK (`reason` COLLATE utf8mb4_bin IN ('PURCHASE', 'VIP_WEEKLY', 'ACTIVATION', 'REFUND', 'ADMIN_ADJUST'));
