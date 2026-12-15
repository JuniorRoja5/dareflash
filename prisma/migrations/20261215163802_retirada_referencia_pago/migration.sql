-- PQA-1 · LA REFERENCIA DE LA TRANSFERENCIA de un cobro pagado.
--
-- Opcional: la escribe el admin al «Marcar como pagada» (la del banco, para encontrar el pago en el
-- extracto). Se ve en el detalle del cobro en el panel y va también en la traza de la transición. NULL =
-- sin referencia, que es lo que significa para todas las pagadas de antes: no hay nada que rellenar.
--
-- SE PUEDE VOLVER A LANZAR: MariaDB no deshace el DDL a medias (IF NOT EXISTS).

ALTER TABLE `Withdrawal` ADD COLUMN IF NOT EXISTS `referenciaPago` VARCHAR(100) NULL;
