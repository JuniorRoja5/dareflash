-- PBC · BORRAR LA CUENTA.
--
-- Dos catálogos crecen en un valor:
--  - `VerificationToken.purpose` + `ACCOUNT_DELETE`: el enlace de correo con el que borra su cuenta quien
--    no tiene contraseña (solo Google) o no puede entrar (suspendida). Propósito propio: ningún otro
--    enlace borra una cuenta.
--  - `BoostLedger.reason` + `BAJA_CUENTA`: la fila que deja los Boost a 0 al borrar la cuenta (el saldo
--    nunca se pone a cero con un UPDATE suelto). Los puntos y el monedero no tienen CHECK en esa columna
--    (ver `VALORES_RAZON_PUNTOS` y `VALORES_REF_WALLET`).
--
-- En BINARIO (`COLLATE utf8mb4_bin`), como el resto de catálogos (PCK). Cada lista sale de su constante y
-- `catalogos-exactos` ata el CHECK en vigor a ella. Añadir un valor no invalida ninguna fila existente.
--
-- SE PUEDE VOLVER A LANZAR: cada ADD CONSTRAINT va precedido de su DROP CONSTRAINT IF EXISTS.

ALTER TABLE `VerificationToken` DROP CONSTRAINT IF EXISTS `VerificationToken_purpose_catalogo`;
ALTER TABLE `VerificationToken` ADD CONSTRAINT `VerificationToken_purpose_catalogo` CHECK (`purpose` COLLATE utf8mb4_bin IN ('EMAIL_VERIFY', 'LOGIN_UNLOCK', 'PASSWORD_RESET', 'EMAIL_CHANGE', 'ACCOUNT_DELETE'));

ALTER TABLE `BoostLedger` DROP CONSTRAINT IF EXISTS `BoostLedger_reason_catalogo`;
ALTER TABLE `BoostLedger` ADD CONSTRAINT `BoostLedger_reason_catalogo` CHECK (`reason` COLLATE utf8mb4_bin IN ('PURCHASE', 'VIP_WEEKLY', 'ACTIVATION', 'REFUND', 'ADMIN_ADJUST', 'BAJA_CUENTA'));
