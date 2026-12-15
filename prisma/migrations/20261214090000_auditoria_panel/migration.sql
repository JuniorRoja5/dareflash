-- PQA · LA AUDITORÍA DEL PANEL (/panel/auditoria).
--
-- La pantalla pagina `AuditLog` por keyset sobre `(createdAt, id)`, de la más reciente atrás, sin filtro
-- o filtrada por acción y/o por quién. La acción ya tenía su índice (`[action, createdAt, id]`); faltaban:
--  - `[createdAt, id]`: la tabla entera, sin filtro;
--  - `[actorId, createdAt, id]`: filtrada por quién. Empieza por `actorId`, así que sustituye al
--    `[actorId]` de antes (cualquier búsqueda por actor sola lo sigue usando).
--
-- Solo índices: ninguna fila cambia.
--
-- SE PUEDE VOLVER A LANZAR: MariaDB no deshace el DDL a medias, así que una pasada cortada a la mitad
-- deja parte hecha, y la siguiente no puede fallar por lo que ya está (IF NOT EXISTS / IF EXISTS).
-- El orden importa: el índice nuevo por `actorId` se crea ANTES de borrar el viejo, para que una
-- clave foránea sobre `actorId` tenga siempre un índice que la sostenga.

CREATE INDEX IF NOT EXISTS `AuditLog_actorId_createdAt_id_idx` ON `AuditLog`(`actorId`, `createdAt`, `id`);
CREATE INDEX IF NOT EXISTS `AuditLog_createdAt_id_idx` ON `AuditLog`(`createdAt`, `id`);
DROP INDEX IF EXISTS `AuditLog_actorId_idx` ON `AuditLog`;
