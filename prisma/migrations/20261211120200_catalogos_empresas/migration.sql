-- PCK2 3/9 · EMPRESAS Y PROPUESTAS.
--
-- Estado, tipo de cuenta, tipo de negocio y motivo de rechazo de una empresa; estado, motivo de
-- rechazo y categoría de una propuesta de reto.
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
UPDATE `Empresa` SET `estado` = UPPER(`estado`) WHERE `estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('PENDIENTE', 'VERIFICADA', 'RECHAZADA', 'SUSPENDIDA');
UPDATE `Empresa` SET `tipoCuenta` = UPPER(`tipoCuenta`) WHERE `tipoCuenta` COLLATE utf8mb4_bin <> UPPER(`tipoCuenta`) AND UPPER(`tipoCuenta`) COLLATE utf8mb4_bin IN ('EMPRESA', 'MARCA_PERSONAL');
UPDATE `Empresa` SET `tipoNegocio` = UPPER(`tipoNegocio`) WHERE `tipoNegocio` COLLATE utf8mb4_bin <> UPPER(`tipoNegocio`) AND UPPER(`tipoNegocio`) COLLATE utf8mb4_bin IN ('FISICO', 'ONLINE', 'MARCA_O_DIGITAL');
UPDATE `Empresa` SET `motivoRechazo` = UPPER(`motivoRechazo`) WHERE `motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('DATOS_INSUFICIENTES', 'WEB_NO_VALIDA', 'ACTIVIDAD_NO_PERMITIDA', 'SOSPECHA_FRAUDE', 'DUPLICADA');
UPDATE `RetoSolicitud` SET `estado` = UPPER(`estado`) WHERE `estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CADUCADA');
UPDATE `RetoSolicitud` SET `motivoRechazo` = UPPER(`motivoRechazo`) WHERE `motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('FECHAS_NO_VIABLES', 'PREMIO_NO_ADECUADO', 'CONTENIDO_NO_PERMITIDO', 'DATOS_INSUFICIENTES', 'DUPLICADA');
UPDATE `RetoSolicitud` SET `category` = LOWER(`category`) WHERE `category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos');
-- 1b. Las ETIQUETAS de una categoría («🎭 Humor», «Música») a su CLAVE: la semilla guardaba la etiqueta.
UPDATE `RetoSolicitud` SET `category` = 'humor' WHERE `category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor');
UPDATE `RetoSolicitud` SET `category` = 'fitness' WHERE `category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness');
UPDATE `RetoSolicitud` SET `category` = 'musica' WHERE `category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música');
UPDATE `RetoSolicitud` SET `category` = 'baile' WHERE `category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile');
UPDATE `RetoSolicitud` SET `category` = 'gaming' WHERE `category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming');
UPDATE `RetoSolicitud` SET `category` = 'lifestyle' WHERE `category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle');
UPDATE `RetoSolicitud` SET `category` = 'street' WHERE `category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street');
UPDATE `RetoSolicitud` SET `category` = 'arte' WHERE `category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte');
UPDATE `RetoSolicitud` SET `category` = 'viajes' WHERE `category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes');
UPDATE `RetoSolicitud` SET `category` = 'talento' WHERE `category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento');
UPDATE `RetoSolicitud` SET `category` = 'tecnologia' WHERE `category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología');
UPDATE `RetoSolicitud` SET `category` = 'moda' WHERE `category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda');
UPDATE `RetoSolicitud` SET `category` = 'motivacion' WHERE `category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación');
UPDATE `RetoSolicitud` SET `category` = 'retos' WHERE `category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos');

-- 2. Los CHECK.
ALTER TABLE `Empresa` DROP CONSTRAINT IF EXISTS `Empresa_estado_catalogo`;
ALTER TABLE `Empresa` ADD CONSTRAINT `Empresa_estado_catalogo` CHECK (`estado` COLLATE utf8mb4_bin IN ('PENDIENTE', 'VERIFICADA', 'RECHAZADA', 'SUSPENDIDA'));
ALTER TABLE `Empresa` DROP CONSTRAINT IF EXISTS `Empresa_tipoCuenta_catalogo`;
ALTER TABLE `Empresa` ADD CONSTRAINT `Empresa_tipoCuenta_catalogo` CHECK (`tipoCuenta` COLLATE utf8mb4_bin IN ('EMPRESA', 'MARCA_PERSONAL'));
ALTER TABLE `Empresa` DROP CONSTRAINT IF EXISTS `Empresa_tipoNegocio_catalogo`;
ALTER TABLE `Empresa` ADD CONSTRAINT `Empresa_tipoNegocio_catalogo` CHECK (`tipoNegocio` COLLATE utf8mb4_bin IN ('FISICO', 'ONLINE', 'MARCA_O_DIGITAL'));
ALTER TABLE `Empresa` DROP CONSTRAINT IF EXISTS `Empresa_motivoRechazo_catalogo`;
ALTER TABLE `Empresa` ADD CONSTRAINT `Empresa_motivoRechazo_catalogo` CHECK (`motivoRechazo` IS NULL OR `motivoRechazo` COLLATE utf8mb4_bin IN ('DATOS_INSUFICIENTES', 'WEB_NO_VALIDA', 'ACTIVIDAD_NO_PERMITIDA', 'SOSPECHA_FRAUDE', 'DUPLICADA'));
ALTER TABLE `RetoSolicitud` DROP CONSTRAINT IF EXISTS `RetoSolicitud_estado_catalogo`;
ALTER TABLE `RetoSolicitud` ADD CONSTRAINT `RetoSolicitud_estado_catalogo` CHECK (`estado` COLLATE utf8mb4_bin IN ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CADUCADA'));
ALTER TABLE `RetoSolicitud` DROP CONSTRAINT IF EXISTS `RetoSolicitud_motivoRechazo_catalogo`;
ALTER TABLE `RetoSolicitud` ADD CONSTRAINT `RetoSolicitud_motivoRechazo_catalogo` CHECK (`motivoRechazo` IS NULL OR `motivoRechazo` COLLATE utf8mb4_bin IN ('FECHAS_NO_VIABLES', 'PREMIO_NO_ADECUADO', 'CONTENIDO_NO_PERMITIDO', 'DATOS_INSUFICIENTES', 'DUPLICADA'));
ALTER TABLE `RetoSolicitud` DROP CONSTRAINT IF EXISTS `RetoSolicitud_category_catalogo`;
ALTER TABLE `RetoSolicitud` ADD CONSTRAINT `RetoSolicitud_category_catalogo` CHECK (`category` COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'));
