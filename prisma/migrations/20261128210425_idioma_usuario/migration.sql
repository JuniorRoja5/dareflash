-- Fase 11 · P5c1: el idioma que ELIGIÓ el usuario (NULL = no ha elegido).
--
-- ADITIVA A PROPÓSITO: columna nueva y NULL, sin DEFAULT ni relleno. NULL es la verdad para todas las
-- cuentas de hoy (nadie ha elegido nada), y no se deduce de ningún sitio. El código anterior arranca
-- igual sobre esta base: no lee la columna ni la exige, y una vuelta atrás no tiene que deshacer nada.
--
-- El CHECK repite en la BD el catálogo cerrado de `lib/formato` (`IDIOMAS`): un valor fuera de él no
-- entra ni por la app (`idiomaParaGuardar`) ni por un UPDATE a mano. Prisma no modela los CHECK, así
-- que no lo ve ni lo cuenta como deriva. Si el catálogo crece, este CHECK se cambia en su migración.
-- AlterTable
ALTER TABLE `User` ADD COLUMN `idioma` VARCHAR(2) NULL;
ALTER TABLE `User` ADD CONSTRAINT `User_idioma_catalogo` CHECK (`idioma` IS NULL OR `idioma` IN ('es', 'en', 'de'));
