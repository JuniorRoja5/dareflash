/**
 * EL CLIENTE DE DIDIT (PV2) — server-only. La verificación de identidad: documento, prueba de vida y
 * cara, en la página alojada de Didit.
 *
 * Con el patrón de `ClienteBunny`: una interfaz INYECTABLE (`ClienteDidit`), la implementación real con
 * `fetch` (sin dependencia npm) y un doble en los tests. La configuración se pasa EXPLÍCITA (no lee
 * `env` aquí): el borde (la ruta, el worker) la lee y la pasa.
 *
 * Verificado en la documentación de Didit (dic 2026):
 *  - Crear sesión: POST https://verification.didit.me/v3/session/ con `x-api-key`. Con el mismo
 *    `workflow_id` + `vendor_data` devuelve la sesión SIN TERMINAR que ya hubiera (también 201).
 *  - Decisión: GET /v3/session/{id}/decision/. Clave mala o caducada = 401; sin clave o sin permiso =
 *    403; sesión inexistente = 404.
 *  - Borrar: DELETE /v3/session/{id}/delete/ → 200 con cuerpo (ya no 204). 404 = ya no existe;
 *    409 `in_filed_report` = está en un informe regulatorio y NO se borra; 503 = repetir.
 *
 * ┌─ LO QUE SALE DE AQUÍ, Y LO QUE NO ────────────────────────────────────────────────────────────┐
 * │ La decisión de Didit trae el documento entero: número, fecha de nacimiento, fotos, URLs. De     │
 * │ aquí sale SOLO `DecisionDidit` (seis claves): el estado, el entorno, a quién pertenece, el      │
 * │ nombre, si es MAYOR DE EDAD y el documento (país, tipo y número, PDC) para calcular su HUELLA en │
 * │ el acto: quien lo recibe no lo guarda. La fecha de nacimiento se usa DENTRO y no sale, ni va a un │
 * │ log. Lo fija `tests/didit-cliente` (las claves exactas).                                         │
 * │                                                                                                  │
 * │ NINGÚN ERROR LLEVA EL CUERPO DE LA RESPUESTA: solo el método, la ruta y el estado HTTP. Un cuerpo │
 * │ de error de Didit puede traer datos de la sesión.                                                 │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
import "server-only";

import {
  DIDIT_TIMEOUT_MS,
  EDAD_MIN_USO,
  type EntornoDidit,
  type EstadoVerificacion,
} from "@/config/constants";
import type { DocumentoDidit } from "@/lib/documento-identidad";
import { edadEn, leerFechaNacimiento } from "@/lib/edad";

const API_BASE = "https://verification.didit.me";

/** Lo que el cliente necesita de la configuración. Lo pasa quien llama (lee `env` en el borde). */
export interface ConfigDidit {
  apiKey: string;
  workflowId: string;
  entorno: EntornoDidit;
}

// ── Errores tipados ─────────────────────────────────────────────────────────────────────────────

/** 401/403: la clave no vale (mala, caducada, revocada o sin permiso). No se arregla reintentando. */
export class DiditClaveRechazada extends Error {
  constructor(operacion: string, status: number) {
    super(`Didit ${operacion}: clave de Didit rechazada (HTTP ${status})`);
    this.name = "DiditClaveRechazada";
  }
}

/** 404: la sesión no existe (o ya se borró). */
export class DiditNoExiste extends Error {
  constructor(operacion: string) {
    super(`Didit ${operacion}: la sesión no existe (HTTP 404)`);
    this.name = "DiditNoExiste";
  }
}

/** 5xx, 429, tiempo agotado o fallo de red: transitorio, se reintenta. */
export class DiditTransitorio extends Error {
  constructor(operacion: string, detalle: string) {
    super(`Didit ${operacion}: fallo transitorio (${detalle})`);
    this.name = "DiditTransitorio";
  }
}

/** 409 `in_filed_report` al borrar: la sesión está en un informe regulatorio y Didit no la borra. */
export class DiditEnInforme extends Error {
  constructor(operacion: string) {
    super(`Didit ${operacion}: la sesión está en un informe regulatorio (409 in_filed_report)`);
    this.name = "DiditEnInforme";
  }
}

/** Cualquier otra respuesta inesperada (400, otro 409, una respuesta sin los campos que hacen falta). */
export class DiditError extends Error {
  constructor(operacion: string, detalle: string) {
    super(`Didit ${operacion}: ${detalle}`);
    this.name = "DiditError";
  }
}

/** Un estado de Didit fuera del catálogo: no se adivina. Lleva el `session_id` para buscarlo. */
export class EstadoDiditDesconocido extends Error {
  constructor(sessionId: string) {
    super(`Didit: estado desconocido en la sesión ${sessionId}`);
    this.name = "EstadoDiditDesconocido";
  }
}

// ── Estados ─────────────────────────────────────────────────────────────────────────────────────

/**
 * EL MAPA CERRADO de los estados de Didit al catálogo propio (`VALORES_ESTADO_VERIFICACION`). Por la
 * forma en MINÚSCULAS: la doc da «Approved» en el esquema y «APPROVED» en sus ejemplos, y el mismo
 * estado no puede romper por cómo venga escrito. «Awaiting User» (solo KYB) no está: un estado que no
 * esperamos es un error con su `session_id`, nunca una suposición.
 */
const ESTADOS: Readonly<Record<string, EstadoVerificacion>> = {
  "not started": "CREADA",
  "in progress": "EN_CURSO",
  "in review": "EN_REVISION",
  resubmitted: "REENVIADA",
  approved: "APROBADA",
  declined: "RECHAZADA",
  expired: "CADUCADA",
  abandoned: "ABANDONADA",
  "kyc expired": "DOCUMENTO_CADUCADO",
};

/** Traduce un estado de Didit. Desconocido o mal tipado → `EstadoDiditDesconocido`. */
export function estadoDeDidit(valor: unknown, sessionId: string): EstadoVerificacion {
  const clave = typeof valor === "string" ? valor.trim().toLowerCase() : "";
  const estado = Object.hasOwn(ESTADOS, clave) ? ESTADOS[clave] : undefined;
  if (!estado) throw new EstadoDiditDesconocido(sessionId);
  return estado;
}

// ── La decisión ─────────────────────────────────────────────────────────────────────────────────

/** LO ÚNICO que sale de una decisión de Didit. Seis claves; ni una más (`tests/didit-cliente`). */
export interface DecisionDidit {
  estado: EstadoVerificacion;
  /** `live` | `sandbox` según Didit, o `null` si no lo dice. */
  entorno: string | null;
  /** El `vendor_data` de la sesión: nuestro `User.id`. */
  vendorData: string | null;
  /** El nombre del documento aprobado, o `null` si no hay (o el workflow no lo devuelve). */
  nombre: { nombre: string; apellidos: string } | null;
  /**
   * ¿Mayor de `EDAD_MIN_USO` según la fecha de nacimiento del documento aprobado, HOY? `null` si no
   * hay documento aprobado o la fecha no vino (falla cerrada: quien llama no habilita).
   */
  mayorDeEdad: boolean | null;
  /**
   * EL DOCUMENTO APROBADO (PDC), para su HUELLA y nada más: `issuing_state`, `document_type` y
   * `document_number` de la entrada aprobada. Quien lo recibe calcula la huella en el acto y lo
   * descarta: no se guarda, no se registra y no sale hacia ningún log. `null` si falta alguno (falla
   * cerrada: sin huella no se habilita).
   */
  documento: DocumentoDidit | null;
}

const texto = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

/**
 * Lee el cuerpo de una decisión (PURA, exportada para los tests). La entrada que cuenta es la de
 * `id_verifications[]` con su propio `status` aprobado: la doc dice que el estado de cada paso es
 * independiente del global, y puede haber varias. La fecha de nacimiento se lee y se descarta aquí.
 */
export function leerCuerpoDecision(json: unknown, sessionId: string, ahora: Date): DecisionDidit {
  const d = (json ?? {}) as Record<string, unknown>;
  const estado = estadoDeDidit(d["status"], sessionId);
  const entradas = Array.isArray(d["id_verifications"]) ? d["id_verifications"] : [];
  const aprobada = entradas.find(
    (e): e is Record<string, unknown> =>
      typeof e === "object" &&
      e !== null &&
      typeof (e as Record<string, unknown>)["status"] === "string" &&
      ((e as Record<string, unknown>)["status"] as string).trim().toLowerCase() === "approved",
  );

  let nombre: DecisionDidit["nombre"] = null;
  let mayorDeEdad: boolean | null = null;
  let documento: DocumentoDidit | null = null;
  if (aprobada) {
    const n = texto(aprobada["first_name"]);
    const a = texto(aprobada["last_name"]);
    nombre = n && a ? { nombre: n, apellidos: a } : null;
    // `leerFechaNacimiento` exige AAAA-MM-DD, que el día exista, que no sea futuro ni imposible: lo
    // que no pase es `null`, y `null` no habilita.
    const nacimiento = leerFechaNacimiento(aprobada["date_of_birth"], ahora);
    mayorDeEdad = nacimiento ? edadEn(nacimiento, ahora) >= EDAD_MIN_USO : null;
    const pais = texto(aprobada["issuing_state"]);
    const tipo = texto(aprobada["document_type"]);
    const numero = texto(aprobada["document_number"]);
    documento = pais && tipo && numero ? { pais, tipo, numero } : null;
  }

  return {
    estado,
    entorno: texto(d["environment"]),
    vendorData: texto(d["vendor_data"]),
    nombre,
    mayorDeEdad,
    documento,
  };
}

// ── El cliente ──────────────────────────────────────────────────────────────────────────────────

export interface SesionCreada {
  sessionId: string;
  url: string;
  estado: EstadoVerificacion;
}

export interface ClienteDidit {
  /** Crea (o, si hay una sin terminar del mismo usuario, devuelve) una sesión de verificación. */
  crearSesion(
    config: ConfigDidit,
    entrada: {
      vendorData: string;
      language: string;
      callback: string;
      expiracionS: number;
    },
  ): Promise<SesionCreada>;
  /** La decisión de una sesión, ya reducida a `DecisionDidit`. */
  leerDecision(config: ConfigDidit, sessionId: string, ahora: Date): Promise<DecisionDidit>;
  /** Borra la sesión en Didit («procesar y purgar»). 404 = ya no existe = hecho. */
  borrarSesion(config: ConfigDidit, sessionId: string): Promise<void>;
}

/** Una llamada a Didit con su tiempo máximo y sus errores tipados. Nunca devuelve el cuerpo de un error. */
async function pedir(
  config: ConfigDidit,
  metodo: "GET" | "POST" | "DELETE",
  ruta: string,
  operacion: string,
  cuerpo?: unknown,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${ruta}`, {
      method: metodo,
      headers: {
        "x-api-key": config.apiKey,
        Accept: "application/json",
        ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
      signal: AbortSignal.timeout(DIDIT_TIMEOUT_MS),
      redirect: "error",
    });
  } catch (e) {
    const tiempo = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new DiditTransitorio(operacion, tiempo ? "tiempo agotado" : "fallo de red");
  }
  if (res.ok) return res;
  // Un error cuyo cuerpo NO se va a leer se cancela antes de lanzar: si no, la conexión se queda
  // retenida hasta que el recolector la suelte.
  const descartar = () => res.body?.cancel().catch(() => {});
  if (res.status === 401 || res.status === 403) {
    await descartar();
    throw new DiditClaveRechazada(operacion, res.status);
  }
  if (res.status === 404) {
    await descartar();
    throw new DiditNoExiste(operacion);
  }
  if (res.status === 429 || res.status >= 500) {
    await descartar();
    throw new DiditTransitorio(operacion, `HTTP ${res.status}`);
  }
  if (res.status === 409) {
    // Solo se mira el CÓDIGO del 409, para distinguir el informe regulatorio; el resto del cuerpo no
    // se lee ni se propaga.
    const codigo = await res
      .json()
      .then((j: unknown) => (j as { code?: unknown } | null)?.code)
      .catch(() => undefined);
    if (codigo === "in_filed_report") throw new DiditEnInforme(operacion);
    throw new DiditError(operacion, `HTTP ${res.status}`);
  }
  await descartar();
  throw new DiditError(operacion, `HTTP ${res.status}`);
}

/** Cliente HTTP real de Didit (fetch). La clave va en `x-api-key`, solo en el servidor. */
export const clienteDiditReal: ClienteDidit = {
  async crearSesion(config, entrada) {
    const res = await pedir(config, "POST", "/v3/session/", "crear sesión", {
      workflow_id: config.workflowId,
      vendor_data: entrada.vendorData,
      // Sin PII: solo la versión de lo que mandamos, por si un día cambia.
      metadata: { v: 1 },
      language: entrada.language,
      callback: entrada.callback,
      // `both`: vuelven a nuestra página el dispositivo que empezó Y el que termina (el móvil del QR).
      callback_method: "both",
      session_expiration_time: entrada.expiracionS,
    });
    const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const sessionId = texto(j?.["session_id"]);
    const url = texto(j?.["url"]);
    if (!sessionId || !url) throw new DiditError("crear sesión", "respuesta sin session_id o url");
    return { sessionId, url, estado: estadoDeDidit(j?.["status"], sessionId) };
  },

  async leerDecision(config, sessionId, ahora) {
    const res = await pedir(
      config,
      "GET",
      `/v3/session/${encodeURIComponent(sessionId)}/decision/`,
      "leer decisión",
    );
    const j: unknown = await res.json().catch(() => null);
    if (!j) throw new DiditError("leer decisión", "respuesta sin JSON");
    return leerCuerpoDecision(j, sessionId, ahora);
  },

  async borrarSesion(config, sessionId) {
    try {
      await pedir(
        config,
        "DELETE",
        `/v3/session/${encodeURIComponent(sessionId)}/delete/`,
        "borrar sesión",
        // Sin retener la plantilla de la cara (decisión del 4 dic): se borra con la sesión.
        { retain_face_embeddings: false },
      );
    } catch (e) {
      // Ya no existe: lo que queríamos. Borrar dos veces no es un error.
      if (e instanceof DiditNoExiste) return;
      throw e;
    }
  },
};
