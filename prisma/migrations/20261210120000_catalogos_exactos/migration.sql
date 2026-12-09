-- PCK: los CHECK de catálogo comparan EXACTO, con mayúsculas y minúsculas.
--
-- ADITIVA en el sentido que importa: no cambia ninguna columna ni ningún tipo; rehace cinco CHECK con el
-- mismo nombre y añade seis. El código anterior escribe ya exactamente los valores del catálogo.
--
-- EL HUECO: las columnas de texto usan `utf8mb4_unicode_ci`, que NO distingue mayúsculas. Un
-- `idioma IN ('es','en','de')` dejaba entrar 'ES', y un `REGEXP '^[0-9a-f]{64}$'` dejaba entrar una huella
-- en mayúsculas. La app compara EXACTO (`esUnoDe`, `===`), así que la fila entraba en la base de datos y
-- la app no la reconocía: un idioma que no se aplica, un estado que no cae en ninguna rama. Con
-- `COLLATE utf8mb4_bin` la comparación del CHECK es la misma que la de la app (como el de la moneda, PMO).
--
-- PRIMERO SE NORMALIZA. Los cinco CHECK que se rehacen ya existían sin distinguir mayúsculas, así que cada
-- fila de hoy es un valor del catálogo escrito, como mucho, en otra capitalización: pasarla a la del
-- catálogo (LOWER o UPPER, según el catálogo) la deja dentro, siempre. Si no hay ninguna, los UPDATE no
-- tocan nada. Los seis CHECK NUEVOS no se normalizan: tres van sobre un ledger (solo inserción) y una
-- retirada, que no se reescriben; la SELECT previa de Junior tiene que dar 0 en ellos (si no, el ALTER
-- falla, la migración no se aplica y no se despliega nada).
--
-- Los catálogos son los de `src/config/constants.ts` (`IDIOMAS` en `lib/formato`); `catalogos-exactos`
-- exige que cada CHECK diga lo mismo que su constante, y que todo CHECK de la base de datos que compara
-- texto lleve `utf8mb4_bin`.

-- 1. Normalizar (solo filas en otra capitalización; sin ninguna, no tocan nada).
UPDATE `User` SET `idioma` = LOWER(`idioma`) WHERE `idioma` COLLATE utf8mb4_bin <> LOWER(`idioma`);
UPDATE `User` SET `identidadAprobadaEntorno` = LOWER(`identidadAprobadaEntorno`) WHERE `identidadAprobadaEntorno` COLLATE utf8mb4_bin <> LOWER(`identidadAprobadaEntorno`);
UPDATE `VerificacionIdentidad` SET `estado` = UPPER(`estado`) WHERE `estado` COLLATE utf8mb4_bin <> UPPER(`estado`);
UPDATE `VerificacionIdentidad` SET `entorno` = LOWER(`entorno`) WHERE `entorno` COLLATE utf8mb4_bin <> LOWER(`entorno`);
UPDATE `PaymentMethod` SET `ibanHuella` = LOWER(`ibanHuella`) WHERE `ibanHuella` COLLATE utf8mb4_bin <> LOWER(`ibanHuella`);

-- 2. Rehacer los cinco que ya había, con el mismo nombre.
ALTER TABLE `User` DROP CONSTRAINT `User_idioma_catalogo`;
ALTER TABLE `User` ADD CONSTRAINT `User_idioma_catalogo` CHECK (`idioma` IS NULL OR `idioma` COLLATE utf8mb4_bin IN ('es', 'en', 'de'));
ALTER TABLE `User` DROP CONSTRAINT `User_identidadAprobadaEntorno_catalogo`;
ALTER TABLE `User` ADD CONSTRAINT `User_identidadAprobadaEntorno_catalogo` CHECK (`identidadAprobadaEntorno` IS NULL OR `identidadAprobadaEntorno` COLLATE utf8mb4_bin IN ('live', 'sandbox'));
ALTER TABLE `VerificacionIdentidad` DROP CONSTRAINT `VerificacionIdentidad_estado_catalogo`;
ALTER TABLE `VerificacionIdentidad` ADD CONSTRAINT `VerificacionIdentidad_estado_catalogo` CHECK (`estado` COLLATE utf8mb4_bin IN ('CREADA', 'EN_CURSO', 'EN_REVISION', 'REENVIADA', 'APROBADA', 'RECHAZADA', 'CADUCADA', 'ABANDONADA', 'DOCUMENTO_CADUCADO'));
ALTER TABLE `VerificacionIdentidad` DROP CONSTRAINT `VerificacionIdentidad_entorno_catalogo`;
ALTER TABLE `VerificacionIdentidad` ADD CONSTRAINT `VerificacionIdentidad_entorno_catalogo` CHECK (`entorno` COLLATE utf8mb4_bin IN ('live', 'sandbox'));
ALTER TABLE `PaymentMethod` DROP CONSTRAINT `PaymentMethod_ibanHuella_forma`;
ALTER TABLE `PaymentMethod` ADD CONSTRAINT `PaymentMethod_ibanHuella_forma` CHECK (`ibanHuella` COLLATE utf8mb4_bin = '' OR `ibanHuella` COLLATE utf8mb4_bin REGEXP '^[0-9a-f]{64}$');

-- 3. Los que faltaban en las columnas de esta fase (moneda, titular): la moneda de lo que sale de un
--    premio (`MONEDAS_PREMIO`), el método de cobro (`VALORES_METODO_RETIRADA`) y la forma de la huella
--    ligada a una cuenta (la misma que la del método).
ALTER TABLE `ChallengeResult` ADD CONSTRAINT `ChallengeResult_currency_catalogo` CHECK (`currency` COLLATE utf8mb4_bin IN ('USD'));
ALTER TABLE `WalletLedger` ADD CONSTRAINT `WalletLedger_currency_catalogo` CHECK (`currency` COLLATE utf8mb4_bin IN ('USD'));
ALTER TABLE `Withdrawal` ADD CONSTRAINT `Withdrawal_currency_catalogo` CHECK (`currency` COLLATE utf8mb4_bin IN ('USD'));
ALTER TABLE `PaymentMethod` ADD CONSTRAINT `PaymentMethod_metodo_catalogo` CHECK (`metodo` COLLATE utf8mb4_bin IN ('BANK'));
ALTER TABLE `Withdrawal` ADD CONSTRAINT `Withdrawal_metodo_catalogo` CHECK (`metodo` COLLATE utf8mb4_bin IN ('BANK'));
ALTER TABLE `IbanHuella` ADD CONSTRAINT `IbanHuella_huella_forma` CHECK (`huella` COLLATE utf8mb4_bin REGEXP '^[0-9a-f]{64}$');
