-- PCK2 9/9 · LA FORMA DE LOS CÓDIGOS GEOGRÁFICOS.
--
-- No son catálogos cerrados del código (vienen de GeoNames y de MaxMind): su CHECK es de FORMA, en binario,
-- con las expresiones de `FORMATO_PAIS_ISO`, `FORMATO_ESTADO_CODIGO` y `FORMATO_ZONA_CLAVE`. La zona del
-- aforo depende de su alcance, así que su CHECK va por parejas (alcance, forma de la zona).
--
-- Solo se normaliza a mayúsculas lo que, en mayúsculas, ya tiene la forma; cualquier otra cosa hace fallar
-- el ALTER (la SELECT previa lo dice). `Ciudad` es el catálogo de GeoNames que carga su script.
--
-- SE PUEDE VOLVER A LANZAR. MariaDB no deshace el DDL: si esta migración falla a medias, los CHECK que ya
-- había puesto se quedan y Prisma la marca como fallida. Por eso cada ADD CONSTRAINT va precedido de su
-- DROP CONSTRAINT IF EXISTS, y cada UPDATE solo toca filas que aún no están normalizadas (relanzarla no
-- cambia nada más). Qué hacer si falla en producción: README, «Si una migración falla en producción».

-- 1. Normalizar.
UPDATE `Session` SET `geoPais` = UPPER(`geoPais`) WHERE `geoPais` COLLATE utf8mb4_bin <> UPPER(`geoPais`) AND UPPER(`geoPais`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$';
UPDATE `Session` SET `geoEstado` = UPPER(`geoEstado`) WHERE `geoEstado` COLLATE utf8mb4_bin <> UPPER(`geoEstado`) AND UPPER(`geoEstado`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$';
UPDATE `Empresa` SET `paisIso` = UPPER(`paisIso`) WHERE `paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$';
UPDATE `Empresa` SET `fiscalPaisIso` = UPPER(`fiscalPaisIso`) WHERE `fiscalPaisIso` COLLATE utf8mb4_bin <> UPPER(`fiscalPaisIso`) AND UPPER(`fiscalPaisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$';
UPDATE `Publicidad` SET `estadoCodigo` = UPPER(`estadoCodigo`) WHERE `estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$';
UPDATE `PublicidadPais` SET `paisIso` = UPPER(`paisIso`) WHERE `paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$';
UPDATE `Ciudad` SET `paisIso` = UPPER(`paisIso`) WHERE `paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$';
UPDATE `Ciudad` SET `estadoCodigo` = UPPER(`estadoCodigo`) WHERE `estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$';

-- 2. Los CHECK.
ALTER TABLE `Session` DROP CONSTRAINT IF EXISTS `Session_geoPais_forma`;
ALTER TABLE `Session` ADD CONSTRAINT `Session_geoPais_forma` CHECK (`geoPais` IS NULL OR `geoPais` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$');
ALTER TABLE `Session` DROP CONSTRAINT IF EXISTS `Session_geoEstado_forma`;
ALTER TABLE `Session` ADD CONSTRAINT `Session_geoEstado_forma` CHECK (`geoEstado` IS NULL OR `geoEstado` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$');
ALTER TABLE `Empresa` DROP CONSTRAINT IF EXISTS `Empresa_paisIso_forma`;
ALTER TABLE `Empresa` ADD CONSTRAINT `Empresa_paisIso_forma` CHECK (`paisIso` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$');
ALTER TABLE `Empresa` DROP CONSTRAINT IF EXISTS `Empresa_fiscalPaisIso_forma`;
ALTER TABLE `Empresa` ADD CONSTRAINT `Empresa_fiscalPaisIso_forma` CHECK (`fiscalPaisIso` IS NULL OR `fiscalPaisIso` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$');
ALTER TABLE `Publicidad` DROP CONSTRAINT IF EXISTS `Publicidad_estadoCodigo_forma`;
ALTER TABLE `Publicidad` ADD CONSTRAINT `Publicidad_estadoCodigo_forma` CHECK (`estadoCodigo` IS NULL OR `estadoCodigo` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$');
ALTER TABLE `PublicidadPais` DROP CONSTRAINT IF EXISTS `PublicidadPais_paisIso_forma`;
ALTER TABLE `PublicidadPais` ADD CONSTRAINT `PublicidadPais_paisIso_forma` CHECK (`paisIso` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$');
ALTER TABLE `Ciudad` DROP CONSTRAINT IF EXISTS `Ciudad_paisIso_forma`;
ALTER TABLE `Ciudad` ADD CONSTRAINT `Ciudad_paisIso_forma` CHECK (`paisIso` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$');
ALTER TABLE `Ciudad` DROP CONSTRAINT IF EXISTS `Ciudad_estadoCodigo_forma`;
ALTER TABLE `Ciudad` ADD CONSTRAINT `Ciudad_estadoCodigo_forma` CHECK (`estadoCodigo` IS NULL OR `estadoCodigo` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$');
ALTER TABLE `ZonaOcupacion` DROP CONSTRAINT IF EXISTS `ZonaOcupacion_zonaClave_forma`;
ALTER TABLE `ZonaOcupacion` ADD CONSTRAINT `ZonaOcupacion_zonaClave_forma` CHECK (`zonaClave` COLLATE utf8mb4_bin REGEXP '^(CIUDAD:[0-9]+|ESTADO:[A-Z]{2}[.][A-Z0-9]{1,16}|PAIS:[A-Z]{2}|GLOBAL:[*])$');
ALTER TABLE `AforoZonaDia` DROP CONSTRAINT IF EXISTS `AforoZonaDia_zona_forma`;
ALTER TABLE `AforoZonaDia` ADD CONSTRAINT `AforoZonaDia_zona_forma` CHECK ((`alcance` COLLATE utf8mb4_bin = 'CIUDAD' AND `zona` COLLATE utf8mb4_bin REGEXP '^[0-9]+$') OR (`alcance` COLLATE utf8mb4_bin = 'ESTADO' AND `zona` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$') OR (`alcance` COLLATE utf8mb4_bin = 'PAIS' AND `zona` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') OR (`alcance` COLLATE utf8mb4_bin = 'GLOBAL' AND `zona` COLLATE utf8mb4_bin = '*'));
