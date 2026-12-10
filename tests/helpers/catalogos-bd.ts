/**
 * LOS CHECK DE LA PCK2, CON LA CONSTANTE QUE REPITE CADA UNO. Una sola lista: la leen el estructural de
 * `catalogos-exactos` (que existan y que comparen en binario) y los dientes de `catalogos-restantes`.
 */
import {
  CATEGORIES,
  FORMATO_ESTADO_CODIGO,
  FORMATO_PAIS_ISO,
  FORMATO_ZONA_CLAVE,
  MONEDAS_BOOST,
  VALORES_ALCANCE_PUBLICIDAD,
  VALORES_AUDIENCIA_ANUNCIO,
  VALORES_BOOST_REASON,
  VALORES_CHALLENGE_STATUS,
  VALORES_COLOR_NOMBRE,
  VALORES_ESTADO_EMPRESA,
  VALORES_ESTADO_PUBLICIDAD,
  VALORES_ESTADO_RETO_SOLICITUD,
  VALORES_ESTADO_SUSCRIPCION,
  VALORES_JOB_STATUS,
  VALORES_MOTIVO_CIERRE,
  VALORES_MOTIVO_RECHAZO,
  VALORES_MOTIVO_RECHAZO_EMPRESA,
  VALORES_MOTIVO_RECHAZO_RETO,
  VALORES_MOTIVO_RETIRADA_PUBLICIDAD,
  VALORES_NIVEL_AFORO,
  VALORES_PLAN_VIP,
  VALORES_RAZON_CREDITO,
  VALORES_REPORT_REASON,
  VALORES_REPORT_STATUS,
  VALORES_REPORT_TARGET_TYPE,
  VALORES_RETIRADA_COMENTARIO,
  VALORES_TIPO_CUENTA_EMPRESA,
  VALORES_TIPO_NEGOCIO,
  VALORES_VERIFICATION_PURPOSE,
  VALORES_VIDEO_FAILURE_REASON,
  VALORES_WALLET_ENTRY_TYPE,
  VALORES_WALLET_STATUS,
} from "../../src/config/constants";
import { NIVELES } from "../../src/lib/niveles";

const CATEGORIAS = CATEGORIES.map((c) => c.key);

/** `Tabla_columna_catalogo` → la constante cuya lista repite. */
export const CATALOGOS_PCK2: Record<string, readonly string[]> = {
  // 1. Dinero
  WalletLedger_entryType_catalogo: VALORES_WALLET_ENTRY_TYPE,
  WalletLedger_status_catalogo: VALORES_WALLET_STATUS,
  Withdrawal_status_catalogo: VALORES_WALLET_STATUS,
  Withdrawal_motivoRechazo_catalogo: VALORES_MOTIVO_RECHAZO,
  // 2. Retos
  Challenge_status_catalogo: VALORES_CHALLENGE_STATUS,
  Challenge_motivoCierre_catalogo: VALORES_MOTIVO_CIERRE,
  Challenge_nivelMinimo_catalogo: NIVELES.map((n) => n.clave),
  Challenge_category_catalogo: CATEGORIAS,
  // 3. Empresas y propuestas
  Empresa_estado_catalogo: VALORES_ESTADO_EMPRESA,
  Empresa_tipoCuenta_catalogo: VALORES_TIPO_CUENTA_EMPRESA,
  Empresa_tipoNegocio_catalogo: VALORES_TIPO_NEGOCIO,
  Empresa_motivoRechazo_catalogo: VALORES_MOTIVO_RECHAZO_EMPRESA,
  RetoSolicitud_estado_catalogo: VALORES_ESTADO_RETO_SOLICITUD,
  RetoSolicitud_motivoRechazo_catalogo: VALORES_MOTIVO_RECHAZO_RETO,
  RetoSolicitud_category_catalogo: CATEGORIAS,
  // 4. Publicidad y suscripciones
  Publicidad_estado_catalogo: VALORES_ESTADO_PUBLICIDAD,
  Publicidad_retiradaMotivo_catalogo: VALORES_MOTIVO_RETIRADA_PUBLICIDAD,
  Publicidad_alcance_catalogo: VALORES_ALCANCE_PUBLICIDAD,
  Subscription_plan_catalogo: VALORES_PLAN_VIP,
  Subscription_estado_catalogo: VALORES_ESTADO_SUSCRIPCION,
  // 5. Moderación
  Report_status_catalogo: VALORES_REPORT_STATUS,
  Report_targetType_catalogo: VALORES_REPORT_TARGET_TYPE,
  Report_reason_catalogo: VALORES_REPORT_REASON,
  Comment_retiradoMotivo_catalogo: VALORES_RETIRADA_COMENTARIO,
  // 6. Boost
  BoostLedger_currency_catalogo: MONEDAS_BOOST,
  BoostLedger_reason_catalogo: VALORES_BOOST_REASON,
  // 7. El color del nombre VIP
  User_colorNombre_catalogo: VALORES_COLOR_NOMBRE,
  // 8. Los que faltaban en el censo de la PCK
  VerificationToken_purpose_catalogo: VALORES_VERIFICATION_PURPOSE,
  Video_failureReason_catalogo: VALORES_VIDEO_FAILURE_REASON,
  Video_category_catalogo: CATEGORIAS,
  Job_status_catalogo: VALORES_JOB_STATUS,
  Announcement_audiencia_catalogo: VALORES_AUDIENCIA_ANUNCIO,
  AforoZonaDia_alcance_catalogo: VALORES_NIVEL_AFORO,
  CreditoLedger_reason_catalogo: VALORES_RAZON_CREDITO,
};

/**
 * Los CHECK de FORMA (9): nombre → [tabla, columna, la expresión de su constante, un valor que la cumple,
 * el mismo en otra capitalización, uno con otra forma]. Los de otra forma caben en la columna (si no, el
 * rechazo sería por longitud y no por el CHECK).
 */
export const FORMAS: Record<string, [string, string, string, string, string, string]> = {
  Session_geoPais_forma: ["Session", "geoPais", FORMATO_PAIS_ISO, "ES", "es", "E1"],
  Session_geoEstado_forma: [
    "Session",
    "geoEstado",
    FORMATO_ESTADO_CODIGO,
    "ES.60",
    "es.60",
    "ES-60",
  ],
  Empresa_paisIso_forma: ["Empresa", "paisIso", FORMATO_PAIS_ISO, "ES", "es", "E1"],
  Empresa_fiscalPaisIso_forma: ["Empresa", "fiscalPaisIso", FORMATO_PAIS_ISO, "ES", "es", "E1"],
  Publicidad_estadoCodigo_forma: [
    "Publicidad",
    "estadoCodigo",
    FORMATO_ESTADO_CODIGO,
    "ES.60",
    "es.60",
    "ES.",
  ],
  PublicidadPais_paisIso_forma: ["PublicidadPais", "paisIso", FORMATO_PAIS_ISO, "ES", "es", "E1"],
  Ciudad_paisIso_forma: ["Ciudad", "paisIso", FORMATO_PAIS_ISO, "ES", "es", "E1"],
  Ciudad_estadoCodigo_forma: [
    "Ciudad",
    "estadoCodigo",
    FORMATO_ESTADO_CODIGO,
    "ES.60",
    "es.60",
    "60",
  ],
  ZonaOcupacion_zonaClave_forma: [
    "ZonaOcupacion",
    "zonaClave",
    FORMATO_ZONA_CLAVE,
    "PAIS:ES",
    "pais:ES",
    "PAIS:ESP",
  ],
  AforoZonaDia_zona_forma: ["AforoZonaDia", "zona", FORMATO_PAIS_ISO, "ES", "es", "ESP"],
};

/**
 * Un valor que cumple el CHECK de cada columna que lo tiene, para construir filas mínimas: el primero de
 * su catálogo, uno con la forma, y los de la PCK.
 */
export function validosDe(tabla: string): Record<string, string> {
  const v: Record<string, string> = {};
  for (const [nombre, lista] of Object.entries(CATALOGOS_PCK2)) {
    const [t, c] = nombre.split("_");
    if (t === tabla) v[c!] = lista[0]!;
  }
  for (const [t, c, , valido] of Object.values(FORMAS)) if (t === tabla) v[c] = valido;
  const PCK: Record<string, Record<string, string>> = {
    PaymentMethod: { metodo: "BANK", ibanHuella: "" },
    Withdrawal: { currency: "USD", metodo: "BANK" },
    WalletLedger: { currency: "USD" },
    ChallengeResult: { currency: "USD" },
    Challenge: { prizeCurrency: "USD" },
    VerificacionIdentidad: { entorno: "live", estado: "CREADA" },
    IbanHuella: { huella: "a".repeat(64) },
    // La zona del aforo va por parejas: con PAIS, un ISO.
    AforoZonaDia: { alcance: "PAIS", zona: "ES" },
  };
  return { ...v, ...PCK[tabla] };
}
