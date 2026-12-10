-- PCK2 · ANTES DE DESPLEGAR: qué haría cada CHECK nuevo con los datos de hoy. SOLO LECTURA.
--
-- Una fila por CHECK de las nueve migraciones 20261211120000…20261211120800:
--   filas          las de la tabla;
--   se_normalizan  las que arreglan solas los UPDATE de la migración (otra capitalización de un valor
--                  del catálogo, la etiqueta de una categoría en vez de su clave, un código geográfico
--                  en minúsculas);
--   fallarian      las que harían FALLAR la migración. Tiene que ser 0 en todas antes de desplegar.
--
-- Si alguna sale > 0: no se despliega; se miran esas filas y se decide con el analista.
--
-- En el VPS, desde la carpeta del repositorio:
--   docker compose -f docker-compose.prod.yml exec -T mariadb sh -c 'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" -t "$MARIADB_DATABASE"' < scripts/comprobaciones/pck2-antes.sql
--
-- Generada desde las migraciones por tests/helpers/select-pck2.ts (no se edita a mano: el test
-- pck2-antes exige que sea exactamente lo que genera).

SELECT 'catalogos_dinero' AS migracion, 'WalletLedger_entryType_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`entryType` COLLATE utf8mb4_bin IN ('CREDIT', 'DEBIT')) IS FALSE), 0) AS fallarian
  FROM `WalletLedger`
UNION ALL
SELECT 'catalogos_dinero' AS migracion, 'WalletLedger_status_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`status` COLLATE utf8mb4_bin IN ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED', 'COMPLETED')) IS FALSE), 0) AS fallarian
  FROM `WalletLedger`
UNION ALL
SELECT 'catalogos_dinero' AS migracion, 'Withdrawal_status_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`status` COLLATE utf8mb4_bin IN ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED', 'COMPLETED')) IS FALSE), 0) AS fallarian
  FROM `Withdrawal`
UNION ALL
SELECT 'catalogos_dinero' AS migracion, 'Withdrawal_motivoRechazo_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`motivoRechazo` IS NULL OR `motivoRechazo` COLLATE utf8mb4_bin IN ('DATOS_BANCARIOS', 'CUENTA_NO_VERIFICADA', 'SOSPECHA_FRAUDE', 'OTRO')) IS FALSE), 0) AS fallarian
  FROM `Withdrawal`
UNION ALL
SELECT 'catalogos_retos' AS migracion, 'Challenge_status_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('DRAFT', 'PUBLISHED', 'CLOSED'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('DRAFT', 'PUBLISHED', 'CLOSED'), 0) THEN UPPER(`status`) ELSE `status` END) COLLATE utf8mb4_bin IN ('DRAFT', 'PUBLISHED', 'CLOSED')) IS FALSE), 0) AS fallarian
  FROM `Challenge`
UNION ALL
SELECT 'catalogos_retos' AS migracion, 'Challenge_motivoCierre_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`motivoCierre` COLLATE utf8mb4_bin <> UPPER(`motivoCierre`) AND UPPER(`motivoCierre`) COLLATE utf8mb4_bin IN ('CON_GANADORES', 'SIN_MINIMO', 'EMPATE_PENDIENTE'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`motivoCierre` COLLATE utf8mb4_bin <> UPPER(`motivoCierre`) AND UPPER(`motivoCierre`) COLLATE utf8mb4_bin IN ('CON_GANADORES', 'SIN_MINIMO', 'EMPATE_PENDIENTE'), 0) THEN UPPER(`motivoCierre`) ELSE `motivoCierre` END) IS NULL OR (CASE WHEN COALESCE(`motivoCierre` COLLATE utf8mb4_bin <> UPPER(`motivoCierre`) AND UPPER(`motivoCierre`) COLLATE utf8mb4_bin IN ('CON_GANADORES', 'SIN_MINIMO', 'EMPATE_PENDIENTE'), 0) THEN UPPER(`motivoCierre`) ELSE `motivoCierre` END) COLLATE utf8mb4_bin IN ('CON_GANADORES', 'SIN_MINIMO', 'EMPATE_PENDIENTE')) IS FALSE), 0) AS fallarian
  FROM `Challenge`
UNION ALL
SELECT 'catalogos_retos' AS migracion, 'Challenge_nivelMinimo_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`nivelMinimo` COLLATE utf8mb4_bin <> LOWER(`nivelMinimo`) AND LOWER(`nivelMinimo`) COLLATE utf8mb4_bin IN ('rookie', 'challenger', 'pro', 'elite', 'legend'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`nivelMinimo` COLLATE utf8mb4_bin <> LOWER(`nivelMinimo`) AND LOWER(`nivelMinimo`) COLLATE utf8mb4_bin IN ('rookie', 'challenger', 'pro', 'elite', 'legend'), 0) THEN LOWER(`nivelMinimo`) ELSE `nivelMinimo` END) COLLATE utf8mb4_bin IN ('rookie', 'challenger', 'pro', 'elite', 'legend')) IS FALSE), 0) AS fallarian
  FROM `Challenge`
UNION ALL
SELECT 'catalogos_retos' AS migracion, 'Challenge_category_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) THEN LOWER(`category`) WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) THEN 'humor' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) THEN 'fitness' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) THEN 'musica' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) THEN 'baile' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) THEN 'gaming' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) THEN 'lifestyle' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) THEN 'street' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) THEN 'arte' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) THEN 'viajes' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) THEN 'talento' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) THEN 'tecnologia' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) THEN 'moda' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) THEN 'motivacion' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0) THEN 'retos' ELSE `category` END) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos')) IS FALSE), 0) AS fallarian
  FROM `Challenge`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'Empresa_estado_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('PENDIENTE', 'VERIFICADA', 'RECHAZADA', 'SUSPENDIDA'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('PENDIENTE', 'VERIFICADA', 'RECHAZADA', 'SUSPENDIDA'), 0) THEN UPPER(`estado`) ELSE `estado` END) COLLATE utf8mb4_bin IN ('PENDIENTE', 'VERIFICADA', 'RECHAZADA', 'SUSPENDIDA')) IS FALSE), 0) AS fallarian
  FROM `Empresa`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'Empresa_tipoCuenta_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`tipoCuenta` COLLATE utf8mb4_bin <> UPPER(`tipoCuenta`) AND UPPER(`tipoCuenta`) COLLATE utf8mb4_bin IN ('EMPRESA', 'MARCA_PERSONAL'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`tipoCuenta` COLLATE utf8mb4_bin <> UPPER(`tipoCuenta`) AND UPPER(`tipoCuenta`) COLLATE utf8mb4_bin IN ('EMPRESA', 'MARCA_PERSONAL'), 0) THEN UPPER(`tipoCuenta`) ELSE `tipoCuenta` END) COLLATE utf8mb4_bin IN ('EMPRESA', 'MARCA_PERSONAL')) IS FALSE), 0) AS fallarian
  FROM `Empresa`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'Empresa_tipoNegocio_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`tipoNegocio` COLLATE utf8mb4_bin <> UPPER(`tipoNegocio`) AND UPPER(`tipoNegocio`) COLLATE utf8mb4_bin IN ('FISICO', 'ONLINE', 'MARCA_O_DIGITAL'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`tipoNegocio` COLLATE utf8mb4_bin <> UPPER(`tipoNegocio`) AND UPPER(`tipoNegocio`) COLLATE utf8mb4_bin IN ('FISICO', 'ONLINE', 'MARCA_O_DIGITAL'), 0) THEN UPPER(`tipoNegocio`) ELSE `tipoNegocio` END) COLLATE utf8mb4_bin IN ('FISICO', 'ONLINE', 'MARCA_O_DIGITAL')) IS FALSE), 0) AS fallarian
  FROM `Empresa`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'Empresa_motivoRechazo_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('DATOS_INSUFICIENTES', 'WEB_NO_VALIDA', 'ACTIVIDAD_NO_PERMITIDA', 'SOSPECHA_FRAUDE', 'DUPLICADA'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('DATOS_INSUFICIENTES', 'WEB_NO_VALIDA', 'ACTIVIDAD_NO_PERMITIDA', 'SOSPECHA_FRAUDE', 'DUPLICADA'), 0) THEN UPPER(`motivoRechazo`) ELSE `motivoRechazo` END) IS NULL OR (CASE WHEN COALESCE(`motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('DATOS_INSUFICIENTES', 'WEB_NO_VALIDA', 'ACTIVIDAD_NO_PERMITIDA', 'SOSPECHA_FRAUDE', 'DUPLICADA'), 0) THEN UPPER(`motivoRechazo`) ELSE `motivoRechazo` END) COLLATE utf8mb4_bin IN ('DATOS_INSUFICIENTES', 'WEB_NO_VALIDA', 'ACTIVIDAD_NO_PERMITIDA', 'SOSPECHA_FRAUDE', 'DUPLICADA')) IS FALSE), 0) AS fallarian
  FROM `Empresa`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'RetoSolicitud_estado_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CADUCADA'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CADUCADA'), 0) THEN UPPER(`estado`) ELSE `estado` END) COLLATE utf8mb4_bin IN ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CADUCADA')) IS FALSE), 0) AS fallarian
  FROM `RetoSolicitud`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'RetoSolicitud_motivoRechazo_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('FECHAS_NO_VIABLES', 'PREMIO_NO_ADECUADO', 'CONTENIDO_NO_PERMITIDO', 'DATOS_INSUFICIENTES', 'DUPLICADA'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('FECHAS_NO_VIABLES', 'PREMIO_NO_ADECUADO', 'CONTENIDO_NO_PERMITIDO', 'DATOS_INSUFICIENTES', 'DUPLICADA'), 0) THEN UPPER(`motivoRechazo`) ELSE `motivoRechazo` END) IS NULL OR (CASE WHEN COALESCE(`motivoRechazo` COLLATE utf8mb4_bin <> UPPER(`motivoRechazo`) AND UPPER(`motivoRechazo`) COLLATE utf8mb4_bin IN ('FECHAS_NO_VIABLES', 'PREMIO_NO_ADECUADO', 'CONTENIDO_NO_PERMITIDO', 'DATOS_INSUFICIENTES', 'DUPLICADA'), 0) THEN UPPER(`motivoRechazo`) ELSE `motivoRechazo` END) COLLATE utf8mb4_bin IN ('FECHAS_NO_VIABLES', 'PREMIO_NO_ADECUADO', 'CONTENIDO_NO_PERMITIDO', 'DATOS_INSUFICIENTES', 'DUPLICADA')) IS FALSE), 0) AS fallarian
  FROM `RetoSolicitud`
UNION ALL
SELECT 'catalogos_empresas' AS migracion, 'RetoSolicitud_category_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) THEN LOWER(`category`) WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) THEN 'humor' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) THEN 'fitness' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) THEN 'musica' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) THEN 'baile' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) THEN 'gaming' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) THEN 'lifestyle' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) THEN 'street' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) THEN 'arte' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) THEN 'viajes' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) THEN 'talento' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) THEN 'tecnologia' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) THEN 'moda' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) THEN 'motivacion' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0) THEN 'retos' ELSE `category` END) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos')) IS FALSE), 0) AS fallarian
  FROM `RetoSolicitud`
UNION ALL
SELECT 'catalogos_publicidad' AS migracion, 'Publicidad_estado_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('BORRADOR', 'ACTIVA', 'PAUSADA', 'TERMINADA', 'RETIRADA'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('BORRADOR', 'ACTIVA', 'PAUSADA', 'TERMINADA', 'RETIRADA'), 0) THEN UPPER(`estado`) ELSE `estado` END) COLLATE utf8mb4_bin IN ('BORRADOR', 'ACTIVA', 'PAUSADA', 'TERMINADA', 'RETIRADA')) IS FALSE), 0) AS fallarian
  FROM `Publicidad`
UNION ALL
SELECT 'catalogos_publicidad' AS migracion, 'Publicidad_retiradaMotivo_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`retiradaMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradaMotivo`) AND UPPER(`retiradaMotivo`) COLLATE utf8mb4_bin IN ('ENGANOSA', 'CONTENIDO_NO_PERMITIDO', 'DESTINO_PELIGROSO', 'INCUMPLE_NORMAS', 'OTRO'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`retiradaMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradaMotivo`) AND UPPER(`retiradaMotivo`) COLLATE utf8mb4_bin IN ('ENGANOSA', 'CONTENIDO_NO_PERMITIDO', 'DESTINO_PELIGROSO', 'INCUMPLE_NORMAS', 'OTRO'), 0) THEN UPPER(`retiradaMotivo`) ELSE `retiradaMotivo` END) IS NULL OR (CASE WHEN COALESCE(`retiradaMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradaMotivo`) AND UPPER(`retiradaMotivo`) COLLATE utf8mb4_bin IN ('ENGANOSA', 'CONTENIDO_NO_PERMITIDO', 'DESTINO_PELIGROSO', 'INCUMPLE_NORMAS', 'OTRO'), 0) THEN UPPER(`retiradaMotivo`) ELSE `retiradaMotivo` END) COLLATE utf8mb4_bin IN ('ENGANOSA', 'CONTENIDO_NO_PERMITIDO', 'DESTINO_PELIGROSO', 'INCUMPLE_NORMAS', 'OTRO')) IS FALSE), 0) AS fallarian
  FROM `Publicidad`
UNION ALL
SELECT 'catalogos_publicidad' AS migracion, 'Publicidad_alcance_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0) THEN UPPER(`alcance`) ELSE `alcance` END) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL')) IS FALSE), 0) AS fallarian
  FROM `Publicidad`
UNION ALL
SELECT 'catalogos_publicidad' AS migracion, 'Subscription_plan_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`plan` COLLATE utf8mb4_bin <> UPPER(`plan`) AND UPPER(`plan`) COLLATE utf8mb4_bin IN ('VIP_MYTHIC'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`plan` COLLATE utf8mb4_bin <> UPPER(`plan`) AND UPPER(`plan`) COLLATE utf8mb4_bin IN ('VIP_MYTHIC'), 0) THEN UPPER(`plan`) ELSE `plan` END) COLLATE utf8mb4_bin IN ('VIP_MYTHIC')) IS FALSE), 0) AS fallarian
  FROM `Subscription`
UNION ALL
SELECT 'catalogos_publicidad' AS migracion, 'Subscription_estado_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('ACTIVA', 'CANCELADA', 'CORTADA'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`estado` COLLATE utf8mb4_bin <> UPPER(`estado`) AND UPPER(`estado`) COLLATE utf8mb4_bin IN ('ACTIVA', 'CANCELADA', 'CORTADA'), 0) THEN UPPER(`estado`) ELSE `estado` END) COLLATE utf8mb4_bin IN ('ACTIVA', 'CANCELADA', 'CORTADA')) IS FALSE), 0) AS fallarian
  FROM `Subscription`
UNION ALL
SELECT 'catalogos_moderacion' AS migracion, 'Report_status_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'), 0) THEN UPPER(`status`) ELSE `status` END) COLLATE utf8mb4_bin IN ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED')) IS FALSE), 0) AS fallarian
  FROM `Report`
UNION ALL
SELECT 'catalogos_moderacion' AS migracion, 'Report_targetType_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`targetType` COLLATE utf8mb4_bin <> UPPER(`targetType`) AND UPPER(`targetType`) COLLATE utf8mb4_bin IN ('VIDEO', 'SUBMISSION', 'USER', 'COMMENT', 'PUBLICIDAD'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`targetType` COLLATE utf8mb4_bin <> UPPER(`targetType`) AND UPPER(`targetType`) COLLATE utf8mb4_bin IN ('VIDEO', 'SUBMISSION', 'USER', 'COMMENT', 'PUBLICIDAD'), 0) THEN UPPER(`targetType`) ELSE `targetType` END) COLLATE utf8mb4_bin IN ('VIDEO', 'SUBMISSION', 'USER', 'COMMENT', 'PUBLICIDAD')) IS FALSE), 0) AS fallarian
  FROM `Report`
UNION ALL
SELECT 'catalogos_moderacion' AS migracion, 'Report_reason_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`reason` COLLATE utf8mb4_bin <> UPPER(`reason`) AND UPPER(`reason`) COLLATE utf8mb4_bin IN ('SPAM', 'SEXUAL', 'VIOLENCIA', 'ACOSO', 'MENORES', 'DERECHOS', 'OTRO'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`reason` COLLATE utf8mb4_bin <> UPPER(`reason`) AND UPPER(`reason`) COLLATE utf8mb4_bin IN ('SPAM', 'SEXUAL', 'VIOLENCIA', 'ACOSO', 'MENORES', 'DERECHOS', 'OTRO'), 0) THEN UPPER(`reason`) ELSE `reason` END) COLLATE utf8mb4_bin IN ('SPAM', 'SEXUAL', 'VIOLENCIA', 'ACOSO', 'MENORES', 'DERECHOS', 'OTRO')) IS FALSE), 0) AS fallarian
  FROM `Report`
UNION ALL
SELECT 'catalogos_moderacion' AS migracion, 'Comment_retiradoMotivo_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`retiradoMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradoMotivo`) AND UPPER(`retiradoMotivo`) COLLATE utf8mb4_bin IN ('AUTOR', 'MODERACION'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`retiradoMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradoMotivo`) AND UPPER(`retiradoMotivo`) COLLATE utf8mb4_bin IN ('AUTOR', 'MODERACION'), 0) THEN UPPER(`retiradoMotivo`) ELSE `retiradoMotivo` END) IS NULL OR (CASE WHEN COALESCE(`retiradoMotivo` COLLATE utf8mb4_bin <> UPPER(`retiradoMotivo`) AND UPPER(`retiradoMotivo`) COLLATE utf8mb4_bin IN ('AUTOR', 'MODERACION'), 0) THEN UPPER(`retiradoMotivo`) ELSE `retiradoMotivo` END) COLLATE utf8mb4_bin IN ('AUTOR', 'MODERACION')) IS FALSE), 0) AS fallarian
  FROM `Comment`
UNION ALL
SELECT 'catalogos_boost' AS migracion, 'BoostLedger_currency_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`currency` IS NULL OR `currency` COLLATE utf8mb4_bin IN ('USD')) IS FALSE), 0) AS fallarian
  FROM `BoostLedger`
UNION ALL
SELECT 'catalogos_boost' AS migracion, 'BoostLedger_reason_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`reason` COLLATE utf8mb4_bin IN ('PURCHASE', 'VIP_WEEKLY', 'ACTIVATION', 'REFUND', 'ADMIN_ADJUST')) IS FALSE), 0) AS fallarian
  FROM `BoostLedger`
UNION ALL
SELECT 'catalogos_color_nombre' AS migracion, 'User_colorNombre_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`colorNombre` COLLATE utf8mb4_bin <> LOWER(`colorNombre`) AND LOWER(`colorNombre`) COLLATE utf8mb4_bin IN ('verde', 'lima', 'diamante', 'fuego'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`colorNombre` COLLATE utf8mb4_bin <> LOWER(`colorNombre`) AND LOWER(`colorNombre`) COLLATE utf8mb4_bin IN ('verde', 'lima', 'diamante', 'fuego'), 0) THEN LOWER(`colorNombre`) ELSE `colorNombre` END) IS NULL OR (CASE WHEN COALESCE(`colorNombre` COLLATE utf8mb4_bin <> LOWER(`colorNombre`) AND LOWER(`colorNombre`) COLLATE utf8mb4_bin IN ('verde', 'lima', 'diamante', 'fuego'), 0) THEN LOWER(`colorNombre`) ELSE `colorNombre` END) COLLATE utf8mb4_bin IN ('verde', 'lima', 'diamante', 'fuego')) IS FALSE), 0) AS fallarian
  FROM `User`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'VerificationToken_purpose_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`purpose` COLLATE utf8mb4_bin <> UPPER(`purpose`) AND UPPER(`purpose`) COLLATE utf8mb4_bin IN ('EMAIL_VERIFY', 'LOGIN_UNLOCK', 'PASSWORD_RESET', 'EMAIL_CHANGE'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`purpose` COLLATE utf8mb4_bin <> UPPER(`purpose`) AND UPPER(`purpose`) COLLATE utf8mb4_bin IN ('EMAIL_VERIFY', 'LOGIN_UNLOCK', 'PASSWORD_RESET', 'EMAIL_CHANGE'), 0) THEN UPPER(`purpose`) ELSE `purpose` END) COLLATE utf8mb4_bin IN ('EMAIL_VERIFY', 'LOGIN_UNLOCK', 'PASSWORD_RESET', 'EMAIL_CHANGE')) IS FALSE), 0) AS fallarian
  FROM `VerificationToken`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'Video_failureReason_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`failureReason` COLLATE utf8mb4_bin <> UPPER(`failureReason`) AND UPPER(`failureReason`) COLLATE utf8mb4_bin IN ('TRANSCODE_ERROR', 'TOO_LONG', 'UPLOAD_INCOMPLETE', 'OBJETO_INEXISTENTE'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`failureReason` COLLATE utf8mb4_bin <> UPPER(`failureReason`) AND UPPER(`failureReason`) COLLATE utf8mb4_bin IN ('TRANSCODE_ERROR', 'TOO_LONG', 'UPLOAD_INCOMPLETE', 'OBJETO_INEXISTENTE'), 0) THEN UPPER(`failureReason`) ELSE `failureReason` END) IS NULL OR (CASE WHEN COALESCE(`failureReason` COLLATE utf8mb4_bin <> UPPER(`failureReason`) AND UPPER(`failureReason`) COLLATE utf8mb4_bin IN ('TRANSCODE_ERROR', 'TOO_LONG', 'UPLOAD_INCOMPLETE', 'OBJETO_INEXISTENTE'), 0) THEN UPPER(`failureReason`) ELSE `failureReason` END) COLLATE utf8mb4_bin IN ('TRANSCODE_ERROR', 'TOO_LONG', 'UPLOAD_INCOMPLETE', 'OBJETO_INEXISTENTE')) IS FALSE), 0) AS fallarian
  FROM `Video`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'Video_category_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) OR COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) THEN LOWER(`category`) WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) THEN 'humor' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) THEN 'fitness' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) THEN 'musica' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) THEN 'baile' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) THEN 'gaming' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) THEN 'lifestyle' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) THEN 'street' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) THEN 'arte' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) THEN 'viajes' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) THEN 'talento' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) THEN 'tecnologia' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) THEN 'moda' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) THEN 'motivacion' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0) THEN 'retos' ELSE `category` END) IS NULL OR (CASE WHEN COALESCE(`category` COLLATE utf8mb4_bin <> LOWER(`category`) AND LOWER(`category`) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos'), 0) THEN LOWER(`category`) WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎭 Humor', 'Humor'), 0) THEN 'humor' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🏋️ Fitness', 'Fitness'), 0) THEN 'fitness' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎵 Música', 'Música'), 0) THEN 'musica' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💃 Baile', 'Baile'), 0) THEN 'baile' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎮 Gaming', 'Gaming'), 0) THEN 'gaming' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌍 Lifestyle', 'Lifestyle'), 0) THEN 'lifestyle' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🛹 Street', 'Street'), 0) THEN 'street' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🎨 Arte', 'Arte'), 0) THEN 'arte' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('✈️ Viajes', 'Viajes'), 0) THEN 'viajes' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🌟 Talento', 'Talento'), 0) THEN 'talento' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('💻 Tecnología', 'Tecnología'), 0) THEN 'tecnologia' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('👗 Moda', 'Moda'), 0) THEN 'moda' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('🔥 Motivación', 'Motivación'), 0) THEN 'motivacion' WHEN COALESCE(`category` COLLATE utf8mb4_bin IN ('⚡ Retos', 'Retos'), 0) THEN 'retos' ELSE `category` END) COLLATE utf8mb4_bin IN ('humor', 'fitness', 'musica', 'baile', 'gaming', 'lifestyle', 'street', 'arte', 'viajes', 'talento', 'tecnologia', 'moda', 'motivacion', 'retos')) IS FALSE), 0) AS fallarian
  FROM `Video`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'Job_status_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('PENDING', 'RUNNING', 'DONE', 'FAILED'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`status` COLLATE utf8mb4_bin <> UPPER(`status`) AND UPPER(`status`) COLLATE utf8mb4_bin IN ('PENDING', 'RUNNING', 'DONE', 'FAILED'), 0) THEN UPPER(`status`) ELSE `status` END) COLLATE utf8mb4_bin IN ('PENDING', 'RUNNING', 'DONE', 'FAILED')) IS FALSE), 0) AS fallarian
  FROM `Job`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'Announcement_audiencia_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`audiencia` COLLATE utf8mb4_bin <> UPPER(`audiencia`) AND UPPER(`audiencia`) COLLATE utf8mb4_bin IN ('TODOS'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`audiencia` COLLATE utf8mb4_bin <> UPPER(`audiencia`) AND UPPER(`audiencia`) COLLATE utf8mb4_bin IN ('TODOS'), 0) THEN UPPER(`audiencia`) ELSE `audiencia` END) COLLATE utf8mb4_bin IN ('TODOS')) IS FALSE), 0) AS fallarian
  FROM `Announcement`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'AforoZonaDia_alcance_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0) THEN UPPER(`alcance`) ELSE `alcance` END) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL')) IS FALSE), 0) AS fallarian
  FROM `AforoZonaDia`
UNION ALL
SELECT 'catalogos_resto' AS migracion, 'CreditoLedger_reason_catalogo' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`reason` COLLATE utf8mb4_bin IN ('SOCIO_FUNDADOR', 'AJUSTE_ADMIN', 'CONSUMO', 'DEVOLUCION', 'COMPRA')) IS FALSE), 0) AS fallarian
  FROM `CreditoLedger`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Session_geoPais_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`geoPais` COLLATE utf8mb4_bin <> UPPER(`geoPais`) AND UPPER(`geoPais`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`geoPais` COLLATE utf8mb4_bin <> UPPER(`geoPais`) AND UPPER(`geoPais`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`geoPais`) ELSE `geoPais` END) IS NULL OR (CASE WHEN COALESCE(`geoPais` COLLATE utf8mb4_bin <> UPPER(`geoPais`) AND UPPER(`geoPais`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`geoPais`) ELSE `geoPais` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') IS FALSE), 0) AS fallarian
  FROM `Session`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Session_geoEstado_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`geoEstado` COLLATE utf8mb4_bin <> UPPER(`geoEstado`) AND UPPER(`geoEstado`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`geoEstado` COLLATE utf8mb4_bin <> UPPER(`geoEstado`) AND UPPER(`geoEstado`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0) THEN UPPER(`geoEstado`) ELSE `geoEstado` END) IS NULL OR (CASE WHEN COALESCE(`geoEstado` COLLATE utf8mb4_bin <> UPPER(`geoEstado`) AND UPPER(`geoEstado`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0) THEN UPPER(`geoEstado`) ELSE `geoEstado` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$') IS FALSE), 0) AS fallarian
  FROM `Session`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Empresa_paisIso_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`paisIso`) ELSE `paisIso` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') IS FALSE), 0) AS fallarian
  FROM `Empresa`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Empresa_fiscalPaisIso_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`fiscalPaisIso` COLLATE utf8mb4_bin <> UPPER(`fiscalPaisIso`) AND UPPER(`fiscalPaisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`fiscalPaisIso` COLLATE utf8mb4_bin <> UPPER(`fiscalPaisIso`) AND UPPER(`fiscalPaisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`fiscalPaisIso`) ELSE `fiscalPaisIso` END) IS NULL OR (CASE WHEN COALESCE(`fiscalPaisIso` COLLATE utf8mb4_bin <> UPPER(`fiscalPaisIso`) AND UPPER(`fiscalPaisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`fiscalPaisIso`) ELSE `fiscalPaisIso` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') IS FALSE), 0) AS fallarian
  FROM `Empresa`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Publicidad_estadoCodigo_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0) THEN UPPER(`estadoCodigo`) ELSE `estadoCodigo` END) IS NULL OR (CASE WHEN COALESCE(`estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0) THEN UPPER(`estadoCodigo`) ELSE `estadoCodigo` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$') IS FALSE), 0) AS fallarian
  FROM `Publicidad`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'PublicidadPais_paisIso_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`paisIso`) ELSE `paisIso` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') IS FALSE), 0) AS fallarian
  FROM `PublicidadPais`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Ciudad_paisIso_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`paisIso` COLLATE utf8mb4_bin <> UPPER(`paisIso`) AND UPPER(`paisIso`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$', 0) THEN UPPER(`paisIso`) ELSE `paisIso` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') IS FALSE), 0) AS fallarian
  FROM `Ciudad`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'Ciudad_estadoCodigo_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(COALESCE(`estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0)), 0) AS se_normalizan,
       COALESCE(SUM(((CASE WHEN COALESCE(`estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0) THEN UPPER(`estadoCodigo`) ELSE `estadoCodigo` END) IS NULL OR (CASE WHEN COALESCE(`estadoCodigo` COLLATE utf8mb4_bin <> UPPER(`estadoCodigo`) AND UPPER(`estadoCodigo`) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$', 0) THEN UPPER(`estadoCodigo`) ELSE `estadoCodigo` END) COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$') IS FALSE), 0) AS fallarian
  FROM `Ciudad`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'ZonaOcupacion_zonaClave_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((`zonaClave` COLLATE utf8mb4_bin REGEXP '^(CIUDAD:[0-9]+|ESTADO:[A-Z]{2}[.][A-Z0-9]{1,16}|PAIS:[A-Z]{2}|GLOBAL:[*])$') IS FALSE), 0) AS fallarian
  FROM `ZonaOcupacion`
UNION ALL
SELECT 'formatos_geograficos' AS migracion, 'AforoZonaDia_zona_forma' AS chk, COUNT(*) AS filas,
       COALESCE(SUM(0), 0) AS se_normalizan,
       COALESCE(SUM((((CASE WHEN COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0) THEN UPPER(`alcance`) ELSE `alcance` END) COLLATE utf8mb4_bin = 'CIUDAD' AND `zona` COLLATE utf8mb4_bin REGEXP '^[0-9]+$') OR ((CASE WHEN COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0) THEN UPPER(`alcance`) ELSE `alcance` END) COLLATE utf8mb4_bin = 'ESTADO' AND `zona` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}[.][A-Z0-9]{1,16}$') OR ((CASE WHEN COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0) THEN UPPER(`alcance`) ELSE `alcance` END) COLLATE utf8mb4_bin = 'PAIS' AND `zona` COLLATE utf8mb4_bin REGEXP '^[A-Z]{2}$') OR ((CASE WHEN COALESCE(`alcance` COLLATE utf8mb4_bin <> UPPER(`alcance`) AND UPPER(`alcance`) COLLATE utf8mb4_bin IN ('CIUDAD', 'ESTADO', 'PAIS', 'GLOBAL'), 0) THEN UPPER(`alcance`) ELSE `alcance` END) COLLATE utf8mb4_bin = 'GLOBAL' AND `zona` COLLATE utf8mb4_bin = '*')) IS FALSE), 0) AS fallarian
  FROM `AforoZonaDia`;
