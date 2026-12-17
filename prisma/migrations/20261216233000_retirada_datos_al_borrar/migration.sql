-- PDC (16 dic): al borrar una cuenta, sus retiradas pierden `datosPago` (a donde se pago y a nombre de
-- quien, cifrado). Se quedan el importe, la moneda, las fechas, el estado y la `pista`. Para eso la
-- columna admite NULL; solo el borrado de la cuenta la pone a NULL. Ninguna fila cambia aqui.
ALTER TABLE `Withdrawal` MODIFY `datosPago` TEXT NULL;
