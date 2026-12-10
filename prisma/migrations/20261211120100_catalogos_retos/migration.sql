-- PCK2 2/9 · RETOS.
--
-- El estado, el motivo de cierre, el nivel mínimo y la categoría de un reto. `nivelMinimo` con CHECK
-- cierra además el renombrado silencioso de una clave de nivel (`nivelDeClave` es fail-open a propósito:
-- un renombrado sin migrar los retos abría el candado; ahora la migración que lo renombre tiene que
-- tocar también este CHECK).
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
UPDATE `Challenge` SET `status` = UPPER(`status`) WHERE `status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('DRAFT', 'PUBLISHED', 'CLOSED');
UPDATE `Challenge` SET `motivoCierre` = UPPER(`motivoCierre`) WHERE `motivoCierre` COLLATE utf8mb4_bin <> UPPER(`motivoCierre`) AND UPPER(`motivoCierre`) COLLATE utf8mb4_bin IN ('CON_GANADORES', 'SIN_MINIMO', 'EMPATE_PENDIENTE');
UPDATE `Challenge` SET `nivelMinimo` = LOWER(`nivelMinimo`) WHERE `nivelMinimo` COLLATE utf8mb4_bin <> LOWER(`nivelMinimo`) AND LOWER(`nivelMinimo`) COLLATE utf8mb4_bin IN ('rookie', 'challenger', 'pro', 'elite', 'legend');
UPDATE `Challenge` SET `category` = LOWER(`category`) WHERE `category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos');
-- 1b. Las ETIQUETAS de una categoría («🎭 Humor», «Música») a su CLAVE: la semilla guardaba la etiqueta.
UPDATE `Challenge` SET `category` = 'humor' WHERE `category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor');
UPDATE `Challenge` SET `category` = 'fitness' WHERE `category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness');
UPDATE `Challenge` SET `category` = 'musica' WHERE `category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música');
UPDATE `Challenge` SET `category` = 'baile' WHERE `category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile');
UPDATE `Challenge` SET `category` = 'gaming' WHERE `category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming');
UPDATE `Challenge` SET `category` = 'lifestyle' WHERE `category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle');
UPDATE `Challenge` SET `category` = 'street' WHERE `category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street');
UPDATE `Challenge` SET `category` = 'arte' WHERE `category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte');
UPDATE `Challenge` SET `category` = 'viajes' WHERE `category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes');
UPDATE `Challenge` SET `category` = 'talento' WHERE `category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento');
UPDATE `Challenge` SET `category` = 'tecnologia' WHERE `category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología');
UPDATE `Challenge` SET `category` = 'moda' WHERE `category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda');
UPDATE `Challenge` SET `category` = 'motivacion' WHERE `category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación');
UPDATE `Challenge` SET `category` = 'retos' WHERE `category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos');

-- 2. Los CHECK.
ALTER TABLE `Challenge` DROP CONSTRAINT IF EXISTS `Challenge_status_catalogo`;
ALTER TABLE `Challenge` ADD CONSTRAINT `Challenge_status_catalogo` CHECK (`status` COLLATE utf8mb4_bin IN ('DRAFT', 'PUBLISHED', 'CLOSED'));
ALTER TABLE `Challenge` DROP CONSTRAINT IF EXISTS `Challenge_motivoCierre_catalogo`;
ALTER TABLE `Challenge` ADD CONSTRAINT `Challenge_motivoCierre_catalogo` CHECK (`motivoCierre` IS NULL OR `motivoCierre` COLLATE utf8mb4_bin IN ('CON_GANADORES', 'SIN_MINIMO', 'EMPATE_PENDIENTE'));
ALTER TABLE `Challenge` DROP CONSTRAINT IF EXISTS `Challenge_nivelMinimo_catalogo`;
ALTER TABLE `Challenge` ADD CONSTRAINT `Challenge_nivelMinimo_catalogo` CHECK (`nivelMinimo` COLLATE utf8mb4_bin IN ('rookie', 'challenger', 'pro', 'elite', 'legend'));
ALTER TABLE `Challenge` DROP CONSTRAINT IF EXISTS `Challenge_category_catalogo`;
ALTER TABLE `Challenge` ADD CONSTRAINT `Challenge_category_catalogo` CHECK (`category` COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'));
