/**
 * QUÉ SE ENSEÑA EN LAS PANTALLAS DE LA VERIFICACIÓN DE IDENTIDAD (PV3), PURO.
 *
 * /verificacion y /verificacion/vuelta no deciden nada: pintan lo que dice el servidor
 * (`GET /api/verificacion/estado`, o la misma función desde la página). Aquí se traduce ese estado a
 * UNA vista, en un sitio, para que las dos pantallas no puedan contar cosas distintas de lo mismo.
 *
 * ┌─ LA VUELTA NO SE CREE LA URL ─────────────────────────────────────────────────────────────────┐
 * │ Didit vuelve con `?verificationSessionId=…&status=Approved`. Eso lo puede escribir cualquiera: │
 * │ ni se lee ni se pinta. Mientras la fila no esté decidida (el webhook o el job aún no la han    │
 * │ aplicado), la vuelta dice «comprobando», nunca «listo».                                         │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
import type { EstadoVerificacion } from "@/config/constants";
import {
  type ConfigIdentidad,
  type FilaIdentidad,
  habilitacionIdentidad,
  type MotivoIdentidad,
} from "@/lib/identidad-verificada";
import { esRutaLocalSegura } from "@/lib/ruta-siguiente";

/** Lo que el servidor cuenta de la verificación de quien mira (sin PII, sin el id de Didit). */
export interface EstadoVerificacionPersona {
  /** El estado de su última sesión, o `null` si nunca ha empezado una. */
  estado: EstadoVerificacion | null;
  intentosRestantes: number;
  /** Aprobada EN ESTE entorno y sin bloqueo: puede participar y cobrar si la puerta se enciende. */
  habilitado: boolean;
  /** Bloqueada por menor de edad (definitivo). */
  menor: boolean;
  /**
   * PDC: su última aprobación traía un documento que ya está verificado en OTRA cuenta viva. No es
   * definitivo: si aquella cuenta se borra, verificarse otra vez lo resuelve (la huella queda libre).
   */
  duplicada: boolean;
  /** Didit está configurado: se puede empezar una verificación. */
  disponible: boolean;
  /**
   * Lo que dice la PUERTA tal y como está ahora (`habilitacionIdentidad` con la configuración real):
   * `null` si deja pasar —siempre, con la puerta apagada—, o el motivo por el que no.
   */
  puerta: MotivoIdentidad | null;
  /** Adónde volver al terminar: el de su última sesión, solo si es una ruta local segura. */
  siguiente: string | null;
}

/** Lo que enseña /verificacion. */
export type VistaVerificacion =
  | "previa"
  | "enCurso"
  | "yaVerificado"
  | "rechazada"
  | "sinIntentos"
  | "enRevision"
  | "noTerminaste"
  | "menor"
  | "duplicada"
  | "noDisponible";

/** Lo que enseña /verificacion/vuelta con sesión: «comprobando» y «listo», o un estado de /verificacion. */
export type VistaVuelta =
  "comprobando" | "listo" | Exclude<VistaVerificacion, "previa" | "enCurso" | "yaVerificado">;

const EN_REVISION: ReadonlySet<EstadoVerificacion> = new Set(["EN_REVISION", "REENVIADA"]);
/** El documento no valía (rechazada, o caducado): mismo mensaje y mismos consejos. */
const RECHAZADA: ReadonlySet<EstadoVerificacion> = new Set(["RECHAZADA", "DOCUMENTO_CADUCADO"]);
const SIN_TERMINAR: ReadonlySet<EstadoVerificacion> = new Set(["CADUCADA", "ABANDONADA"]);
/** Empezada y sin resultado: la que Didit reutiliza si se vuelve a abrir (no gasta otro intento). */
const A_MEDIAS: ReadonlySet<EstadoVerificacion> = new Set(["CREADA", "EN_CURSO"]);

/**
 * La vista de /verificacion. El ORDEN importa: lo definitivo primero (menor), luego lo que ya está
 * hecho (verificado), luego lo que impide empezar (no disponible, en revisión, sin intentos) y por
 * último cómo acabó la última (rechazada, sin terminar). Sin nada de eso, la pantalla previa.
 */
export function vistaDeVerificacion(e: EstadoVerificacionPersona): VistaVerificacion {
  if (e.menor) return "menor";
  if (e.habilitado) return "yaVerificado";
  if (!e.disponible) return "noDisponible";
  if (e.estado && EN_REVISION.has(e.estado)) return "enRevision";
  // El documento en otra cuenta va ANTES que «sin intentos»: es lo que la persona tiene que saber, y
  // la frase ya le dice que escriba a soporte. El botón solo sale si le quedan intentos.
  if (e.duplicada) return "duplicada";
  if (e.intentosRestantes <= 0) return "sinIntentos";
  if (e.estado && RECHAZADA.has(e.estado)) return "rechazada";
  if (e.estado && SIN_TERMINAR.has(e.estado)) return "noTerminaste";
  // PQA-2 (hallazgo 27): con una sesión a medias la pantalla ya no es la «previa» («Te quedan 3
  // intentos» y «Empezar»), que callaba que hay una empezada. Lo dice, y que continuarla no gasta otro
  // intento: Didit devuelve esa misma sesión. Los intentos que enseña cuentan ESTA (aún no cuenta: si
  // la termina, sí), así que la cifra es la de antes de terminarla, y lo dice así.
  if (e.estado && A_MEDIAS.has(e.estado)) return "enCurso";
  return "previa";
}

/**
 * La vista de la vuelta con sesión. Solo pasa a «listo» si el SERVIDOR dice que está habilitado; lo
 * que aún no está decidido (sin fila, creada, en curso, o aprobada sin aplicar todavía) es
 * «comprobando», y el sondeo sigue.
 */
export function vistaDeVuelta(e: EstadoVerificacionPersona): VistaVuelta {
  if (e.menor) return "menor";
  if (e.habilitado) return "listo";
  if (!e.disponible) return "noDisponible";
  if (e.estado && EN_REVISION.has(e.estado)) return "enRevision";
  if (e.duplicada && e.estado === "APROBADA") return "duplicada";
  if (e.estado && RECHAZADA.has(e.estado)) {
    return e.intentosRestantes > 0 ? "rechazada" : "sinIntentos";
  }
  if (e.estado && SIN_TERMINAR.has(e.estado)) return "noTerminaste";
  return "comprobando";
}

/** ¿Hay que seguir sondeando? Solo mientras no hay nada decidido que enseñar. */
export function vueltaSigueComprobando(v: VistaVuelta): boolean {
  return v === "comprobando";
}

/**
 * Las vistas que llevan el botón de empezar (o de volver a intentarlo, o de continuar). «duplicada», solo con intentos:
 * si la otra cuenta ya no está viva, verificarse otra vez la habilita.
 */
export function vistaConBotonEmpezar(
  v: VistaVerificacion | VistaVuelta,
  intentosRestantes = 1,
): boolean {
  if (v === "duplicada") return intentosRestantes > 0;
  return v === "previa" || v === "enCurso" || v === "rechazada" || v === "noTerminaste";
}

/**
 * EL ÚNICO ENLACE A /verificacion: desde el reto, desde la subida rechazada y desde el monedero. Con
 * `siguiente` solo si es una ruta local segura; si no, sin él (al terminar se va al inicio).
 */
export function enlaceVerificacion(siguiente: string | null | undefined): string {
  return esRutaLocalSegura(siguiente)
    ? `/verificacion?siguiente=${encodeURIComponent(siguiente)}`
    : "/verificacion";
}

/** Adónde lleva «Continuar»: el `siguiente` si es seguro; si no, el inicio. */
export function destinoAlContinuar(siguiente: string | null | undefined): string {
  return esRutaLocalSegura(siguiente) ? siguiente : "/";
}

/**
 * LAS FRASES DE LA PUERTA QUE YA DICE LA API (espacio `api`), resueltas en el servidor y pasadas por
 * prop a quien las pinta en el cliente. Una frase, una clave: la pantalla dice exactamente lo que diría
 * la ruta, y el diccionario de la API no viaja entero al navegador.
 */
export interface FrasesIdentidadApi {
  /** `api.verificacionRequerida`: participar exige verificarse. */
  requerida: string;
  /** `api.identidadNoHabilitada`: bloqueo definitivo (menor). */
  menor: string;
  /** `api.documentoEnOtraCuenta` (PDC): el documento ya está verificado en otra cuenta viva. */
  duplicada: string;
  /** `api.verificacionNoDisponible`. */
  noDisponible: string;
  /** `api.limiteVerificaciones`: sin intentos. */
  limite: string;
  /** `api.yaVerificado`. */
  yaVerificado: string;
  /** `api.verificacionNoAbre`: el fallo de red al empezar. */
  noAbre: string;
}

/** Los códigos de la API que piden verificarse: llevan a /verificacion con el mismo botón. */
export const CODIGOS_PIDEN_VERIFICACION: ReadonlySet<string> = new Set([
  "VERIFICACION_REQUERIDA",
  "COBRO_REQUIERE_VERIFICACION",
]);

/**
 * LA ENTRADA FIJA DE LA PERSONA (PV3b): el apartado de Editar perfil y el aviso previo del monedero.
 * Sale de la MISMA puerta (`habilitacionIdentidad`) con la fila de `User` que la página ya leía, así que
 * dice exactamente lo que diría la ruta: una aprobación de otro entorno es «sin verificar».
 *
 *  - `NADA`: no se pinta nada. Con la puerta APAGADA (no hay nada que pedir) y sin Didit configurado
 *    (no hay con qué verificarse: pedirlo sería un botón que no lleva a ningún sitio).
 *  - `VERIFICADA`, `SIN_VERIFICAR`, `MENOR`, `DUPLICADA` (PDC): lo que dice la puerta.
 *
 * El detalle (rechazada, en revisión, intentos) lo enseña /verificacion: aquí no se repite.
 */
export type EntradaIdentidad = "NADA" | "VERIFICADA" | "SIN_VERIFICAR" | "MENOR" | "DUPLICADA";

export function entradaIdentidad(fila: FilaIdentidad, config: ConfigIdentidad): EntradaIdentidad {
  if (!config.exigida) return "NADA";
  const h = habilitacionIdentidad(fila, config);
  if (h.motivo === null) return "VERIFICADA";
  if (h.motivo === "MENOR") return "MENOR";
  if (h.motivo === "DOCUMENTO_EN_OTRA_CUENTA") return "DUPLICADA";
  if (h.motivo === "NO_DISPONIBLE") return "NADA";
  return "SIN_VERIFICAR";
}
