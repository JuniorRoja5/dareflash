-- PCK2 4/9 · PUBLICIDAD Y SUSCRIPCIONES.
--
-- Estado, motivo de retirada y alcance de una campaña; plan y estado de una suscripción VIP.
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
UPDATE `Publicidad` SET `estado` = UPPER(`estado`) WHERE `estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('BORRADOR', 'ACTIVA', 'PAUSADA', 'TERMINADA', 'RETIRADA');
UPDATE `Publicidad` SET `retiradaMotivo` = UPPER(`retiradaMotivo`) WHERE `retiradaMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradaMotivo`) AND UPPER(`retiradaMotivo`) COLLATE utf8mb4_bin IN ('ENGANOSA', 'CONTENIDO_NO_PERMITIDO', 'DESTINO_PELIGROSO', 'INCUMPLE_NORMAS', 'OTRO');
UPDATE `Publicidad` SET `alcance` = UPPER(`alcance`) WHERE `alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL');
UPDATE `Subscription` SET `plan` = UPPER(`plan`) WHERE `plan` COLLATE utf8mb4_bin <> UPPER(`plan`) AND UPPER(`plan`) COLLATE utf8mb4_bin IN ('VIP_MYTHIC');
UPDATE `Subscription` SET `estado` = UPPER(`estado`) WHERE `estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('ACTIVA', 'CANCELADA', 'CORTADA');

-- 2. Los CHECK.
ALTER TABLE `Publicidad` DROP CONSTRAINT IF EXISTS `Publicidad_estado_catalogo`;
ALTER TABLE `Publicidad` ADD CONSTRAINT `Publicidad_estado_catalogo` CHECK (`estado` COLLATE utf8mb4_bin IN ('BORRADOR', 'ACTIVA', 'PAUSADA', 'TERMINADA', 'RETIRADA'));
ALTER TABLE `Publicidad` DROP CONSTRAINT IF EXISTS `Publicidad_retiradaMotivo_catalogo`;
ALTER TABLE `Publicidad` ADD CONSTRAINT `Publicidad_retiradaMotivo_catalogo` CHECK (`retiradaMotivo` IS NULL OR `retiradaMotivo` COLLATE utf8mb4_bin IN ('ENGANOSA', 'CONTENIDO_NO_PERMITIDO', 'DESTINO_PELIGROSO', 'INCUMPLE_NORMAS', 'OTRO'));
ALTER TABLE `Publicidad` DROP CONSTRAINT IF EXISTS `Publicidad_alcance_catalogo`;
ALTER TABLE `Publicidad` ADD CONSTRAINT `Publicidad_alcance_catalogo` CHECK (`alcance` COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'));
ALTER TABLE `Subscription` DROP CONSTRAINT IF EXISTS `Subscription_plan_catalogo`;
ALTER TABLE `Subscription` ADD CONSTRAINT `Subscription_plan_catalogo` CHECK (`plan` COLLATE utf8mb4_bin IN ('VIP_MYTHIC'));
ALTER TABLE `Subscription` DROP CONSTRAINT IF EXISTS `Subscription_estado_catalogo`;
ALTER TABLE `Subscription` ADD CONSTRAINT `Subscription_estado_catalogo` CHECK (`estado` COLLATE utf8mb4_bin IN ('ACTIVA', 'CANCELADA', 'CORTADA'));
