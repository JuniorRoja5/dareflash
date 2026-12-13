-- PQA · LA AUDITORÍA DEL PANEL (/panel/auditoria).
--
-- La pantalla pagina `AuditLog` por keyset sobre `(createdAt, id)`, de la más reciente atrás, sin filtro
-- o filtrada por acción y/o por quién. La acción ya tenía su índice (`[action, createdAt, id]`); faltaban:
--  - `[createdAt, id]`: la tabla entera, sin filtro;
--  - `[actorId, createdAt, id]`: filtrada por quién. Empieza por `actorId`, así que sustituye al
--    `[actorId]` de antes (cualquier búsqueda por actor sola lo sigue usando).
--
-- Solo índices: ninguna fila cambia.

CREATE INDEX `AuditLog_actorId_createdAt_id_idx` ON `AuditLog`(`actorId`, `createdAt`, `id`);
CREATE INDEX `AuditLog_createdAt_id_idx` ON `AuditLog`(`createdAt`, `id`);
DROP INDEX `AuditLog_actorId_idx` ON `AuditLog`;
