-- PCK2 5/9 · MODERACIÓN.
--
-- Estado, tipo de objeto y motivo de una denuncia; quién retiró un comentario.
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
UPDATE `Report` SET `status` = UPPER(`status`) WHERE `status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED');
UPDATE `Report` SET `targetType` = UPPER(`targetType`) WHERE `targetType` COLLATE utf8mb4_bin <> UPPER(`targetType`) AND UPPER(`targetType`) COLLATE utf8mb4_bin IN ('VIDEO', 'SUBMISSION', 'USER', 'COMMENT', 'PUBLICIDAD');
UPDATE `Report` SET `reason` = UPPER(`reason`) WHERE `reason` COLLATE utf8mb4_bin <> UPPER(`reason`) AND UPPER(`reason`) COLLATE utf8mb4_bin IN ('SPAM', 'SEXUAL', 'VIOLENCIA', 'ACOSO', 'MENORES', 'DERECHOS', 'OTRO');
UPDATE `Comment` SET `retiradoMotivo` = UPPER(`retiradoMotivo`) WHERE `retiradoMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradoMotivo`) AND UPPER(`retiradoMotivo`) COLLATE utf8mb4_bin IN ('AUTOR', 'MODERACION');

-- 2. Los CHECK.
ALTER TABLE `Report` DROP CONSTRAINT IF EXISTS `Report_status_catalogo`;
ALTER TABLE `Report` ADD CONSTRAINT `Report_status_catalogo` CHECK (`status` COLLATE utf8mb4_bin IN ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'));
ALTER TABLE `Report` DROP CONSTRAINT IF EXISTS `Report_targetType_catalogo`;
ALTER TABLE `Report` ADD CONSTRAINT `Report_targetType_catalogo` CHECK (`targetType` COLLATE utf8mb4_bin IN ('VIDEO', 'SUBMISSION', 'USER', 'COMMENT', 'PUBLICIDAD'));
ALTER TABLE `Report` DROP CONSTRAINT IF EXISTS `Report_reason_catalogo`;
ALTER TABLE `Report` ADD CONSTRAINT `Report_reason_catalogo` CHECK (`reason` COLLATE utf8mb4_bin IN ('SPAM', 'SEXUAL', 'VIOLENCIA', 'ACOSO', 'MENORES', 'DERECHOS', 'OTRO'));
ALTER TABLE `Comment` DROP CONSTRAINT IF EXISTS `Comment_retiradoMotivo_catalogo`;
ALTER TABLE `Comment` ADD CONSTRAINT `Comment_retiradoMotivo_catalogo` CHECK (`retiradoMotivo` IS NULL OR `retiradoMotivo` COLLATE utf8mb4_bin IN ('AUTOR', 'MODERACION'));
