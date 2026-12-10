-- PCK2 1/9 · DINERO.
--
-- Los estados y tipos de los movimientos del monedero y de las retiradas, y el motivo de rechazo de
-- una retirada. SIN normalizar: WalletLedger es de solo inserción y una retirada no se reescribe a mano;
-- si una fila no encaja, el ALTER falla, la migración no se aplica y se decide antes de seguir.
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
ALTER TABLE `WalletLedger` DROP CONSTRAINT IF EXISTS `WalletLedger_entryType_catalogo`;
ALTER TABLE `WalletLedger` ADD CONSTRAINT `WalletLedger_entryType_catalogo` CHECK (`entryType` COLLATE utf8mb4_bin IN ('CREDIT', 'DEBIT'));
ALTER TABLE `WalletLedger` DROP CONSTRAINT IF EXISTS `WalletLedger_status_catalogo`;
ALTER TABLE `WalletLedger` ADD CONSTRAINT `WalletLedger_status_catalogo` CHECK (`status` COLLATE utf8mb4_bin IN ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED', 'COMPLETED'));
ALTER TABLE `Withdrawal` DROP CONSTRAINT IF EXISTS `Withdrawal_status_catalogo`;
ALTER TABLE `Withdrawal` ADD CONSTRAINT `Withdrawal_status_catalogo` CHECK (`status` COLLATE utf8mb4_bin IN ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED', 'COMPLETED'));
ALTER TABLE `Withdrawal` DROP CONSTRAINT IF EXISTS `Withdrawal_motivoRechazo_catalogo`;
ALTER TABLE `Withdrawal` ADD CONSTRAINT `Withdrawal_motivoRechazo_catalogo` CHECK (`motivoRechazo` IS NULL OR `motivoRechazo` COLLATE utf8mb4_bin IN ('DATOS_BANCARIOS', 'CUENTA_NO_VERIFICADA', 'SOSPECHA_FRAUDE', 'OTRO'));
