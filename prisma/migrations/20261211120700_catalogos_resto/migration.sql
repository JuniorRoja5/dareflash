-- PCK2 8/9 · LOS QUE FALTABAN EN EL CENSO DE LA PCK.
--
-- Catálogos cerrados del código que el censo de la PCK no listó: el propósito de un token, el fallo y
-- la categoría de un vídeo, el estado de un job, la audiencia de un anuncio, el alcance del aforo y el
-- motivo de un movimiento de créditos (ledger de solo inserción: sin normalizar).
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

-- 1. Normalizar (solo valores del catálogo en otra capitalización).
UPDATE `VerificationToken` SET `purpose` = UPPER(`purpose`) WHERE `purpose` COLLATE utf8mb4_bin <> UPPER(`purpose`) AND UPPER(`purpose`) COLLATE utf8mb4_bin IN ('EMAIL_VERIFY', 'LOGIN_UNLOCK', 'PASSWORD_RESET', 'EMAIL_CHANGE');
UPDATE `Video` SET `failureReason` = UPPER(`failureReason`) WHERE `failureReason` COLLATE utf8mb4_bin <> UPPER(`failureReason`) AND UPPER(`failureReason`) COLLATE utf8mb4_bin IN ('TRANSCODE_ERROR', 'TOO_LONG', 'UPLOAD_INCOMPLETE', 'OBJETO_INEXISTENTE');
UPDATE `Video` SET `category` = LOWER(`category`) WHERE `category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos');
-- 1b. Las ETIQUETAS de una categoría («🎭 Humor», «Música») a su CLAVE: la semilla guardaba la etiqueta.
UPDATE `Video` SET `category` = 'humor' WHERE `category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor');
UPDATE `Video` SET `category` = 'fitness' WHERE `category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness');
UPDATE `Video` SET `category` = 'musica' WHERE `category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música');
UPDATE `Video` SET `category` = 'baile' WHERE `category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile');
UPDATE `Video` SET `category` = 'gaming' WHERE `category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming');
UPDATE `Video` SET `category` = 'lifestyle' WHERE `category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle');
UPDATE `Video` SET `category` = 'street' WHERE `category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street');
UPDATE `Video` SET `category` = 'arte' WHERE `category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte');
UPDATE `Video` SET `category` = 'viajes' WHERE `category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes');
UPDATE `Video` SET `category` = 'talento' WHERE `category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento');
UPDATE `Video` SET `category` = 'tecnologia' WHERE `category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología');
UPDATE `Video` SET `category` = 'moda' WHERE `category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda');
UPDATE `Video` SET `category` = 'motivacion' WHERE `category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación');
UPDATE `Video` SET `category` = 'retos' WHERE `category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos');
UPDATE `Job` SET `status` = UPPER(`status`) WHERE `status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('PENDING', 'RUNNING', 'DONE', 'FAILED');
UPDATE `Announcement` SET `audiencia` = UPPER(`audiencia`) WHERE `audiencia` COLLATE utf8mb4_bin <> UPPER(`audiencia`) AND UPPER(`audiencia`) COLLATE utf8mb4_bin IN ('TODOS');
UPDATE `AforoZonaDia` SET `alcance` = UPPER(`alcance`) WHERE `alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL');

-- 2. Los CHECK.
ALTER TABLE `VerificationToken` DROP CONSTRAINT IF EXISTS `VerificationToken_purpose_catalogo`;
ALTER TABLE `VerificationToken` ADD CONSTRAINT `VerificationToken_purpose_catalogo` CHECK (`purpose` COLLATE utf8mb4_bin IN ('EMAIL_VERIFY', 'LOGIN_UNLOCK', 'PASSWORD_RESET', 'EMAIL_CHANGE'));
ALTER TABLE `Video` DROP CONSTRAINT IF EXISTS `Video_failureReason_catalogo`;
ALTER TABLE `Video` ADD CONSTRAINT `Video_failureReason_catalogo` CHECK (`failureReason` IS NULL OR `failureReason` COLLATE utf8mb4_bin IN ('TRANSCODE_ERROR', 'TOO_LONG', 'UPLOAD_INCOMPLETE', 'OBJETO_INEXISTENTE'));
ALTER TABLE `Video` DROP CONSTRAINT IF EXISTS `Video_category_catalogo`;
ALTER TABLE `Video` ADD CONSTRAINT `Video_category_catalogo` CHECK (`category` IS NULL OR `category` COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'));
ALTER TABLE `Job` DROP CONSTRAINT IF EXISTS `Job_status_catalogo`;
ALTER TABLE `Job` ADD CONSTRAINT `Job_status_catalogo` CHECK (`status` COLLATE utf8mb4_bin IN ('PENDING', 'RUNNING', 'DONE', 'FAILED'));
ALTER TABLE `Announcement` DROP CONSTRAINT IF EXISTS `Announcement_audiencia_catalogo`;
ALTER TABLE `Announcement` ADD CONSTRAINT `Announcement_audiencia_catalogo` CHECK (`audiencia` COLLATE utf8mb4_bin IN ('TODOS'));
ALTER TABLE `AforoZonaDia` DROP CONSTRAINT IF EXISTS `AforoZonaDia_alcance_catalogo`;
ALTER TABLE `AforoZonaDia` ADD CONSTRAINT `AforoZonaDia_alcance_catalogo` CHECK (`alcance` COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'));
ALTER TABLE `CreditoLedger` DROP CONSTRAINT IF EXISTS `CreditoLedger_reason_catalogo`;
ALTER TABLE `CreditoLedger` ADD CONSTRAINT `CreditoLedger_reason_catalogo` CHECK (`reason` COLLATE utf8mb4_bin IN ('SOCIO_FUNDADOR', 'AJUSTE_ADMIN', 'CONSUMO', 'DEVOLUCION', 'COMPRA'));
