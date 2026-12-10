-- PCK2 7/9 · EL COLOR DEL NOMBRE VIP.
--
-- Las claves de `COLORES_NOMBRE_VIP` (un catálogo cerrado del código). NULL = el color de siempre.
--
-- Todos en BINARIO (`COLLATE utf8mb4_bin`): las columnas son `utf8mb4_unicode_ci` y sin él un CHECK deja
-- entrar el valor en otra capitalización (PCK). Cada lista sale de su constante y `catalogos-exactos` ata
-- el CHECK en vigor a ella. La normalización solo toca valores DEL CATÁLOGO escritos con otras
-- mayúsculas; cualquier otro valor se queda como está y hace fallar el ALTER (la SELECT previa lo dice).

-- 1. Normalizar (solo valores del catálogo en otra capitalización).
UPDATE `User` SET `colorNombre` = LOWER(`colorNombre`) WHERE `colorNombre` COLLATE utf8mb4_bin <> LOWER(`colorNombre`) AND LOWER(`colorNombre`) COLLATE utf8mb4_bin IN ('verde', 'lima', 'diamante', 'fuego');

-- 2. Los CHECK.
ALTER TABLE `User` ADD CONSTRAINT `User_colorNombre_catalogo` CHECK (`colorNombre` IS NULL OR `colorNombre` COLLATE utf8mb4_bin IN ('verde', 'lima', 'diamante', 'fuego'));
