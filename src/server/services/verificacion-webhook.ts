/**
 * EL WEBHOOK DE DIDIT (PV2) — server-only. Lo que hace `POST /api/verificacion/webhook`, separado de la
 * ruta para poder probarlo entero con firmas hechas en el test.
 *
 * ┌─ SOLO REGISTRA Y ENCOLA ───────────────────────────────────────────────────────────────────────┐
 * │ No aplica el evento: encola `VERIFICACION_SINCRONIZAR` con el id de NUESTRA fila, y el job lee la │
 * │ decisión con un GET y aplica lo que diga EN ESE MOMENTO. Así el orden de llegada, los duplicados │
 * │ y un segundo evento terminal (`webhook_reconciliation`) dejan de importar, y el cuerpo —que trae  │
 * │ la decisión entera, con el documento— no se guarda en ningún sitio: ni en el Job ni en un log.   │
 * │ Responde enseguida (Didit corta a los 5 s y solo reintenta dos veces).                            │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EL ORDEN DE LAS COMPROBACIONES (la firma, sobre lo que de verdad llega, ANTES de parsear nada):
 *  1. Sin configuración → 503 (Didit reintenta cuando esté puesta).
 *  2. Cuerpo más grande que `VERIFICACION_WEBHOOK_MAX_BYTES` → 413.
 *  3. Sin `X-Timestamp` → 401.
 *  4. `X-Signature` = HMAC-SHA256 en hex de los BYTES CRUDOS con el secreto; si no, `X-Signature-Previous`
 *     con el anterior (rotación). Comparación en tiempo constante; un largo distinto no coincide, sin
 *     lanzar. `X-Signature-Simple` NUNCA: solo firma el sobre, no la decisión.
 *     Por qué `X-Signature` y no V2: V2 firma un JSON canónico al estilo de Python (claves ordenadas,
 *     sin escapar unicode, floats enteros como enteros) que habría que reproducir aquí exacto; un
 *     detalle mal reproducido rechazaría webhooks buenos en silencio. Los bytes crudos no se reinterpretan.
 *  5. Solo entonces `JSON.parse`. El `timestamp` del cuerpo (que SÍ va firmado) tiene que ser el de la
 *     cabecera, y estar a `VERIFICACION_WEBHOOK_VENTANA_S` de ahora como mucho → si no, 401.
 *  6. Otro entorno u otra aplicación → 200 y anomalía (una clave de pruebas nunca aprueba en live).
 *  7. Un tipo que no es `status.updated`, o un estado sin decisión (Not Started, In Progress) → 200.
 *  8. Sesión desconocida (también las de prueba de la consola) → 200. Nunca 404: Didit lo reintentaría.
 *  9. `vendor_data` que no es el dueño de la fila → 200 y anomalía.
 * 10. Encola con `didit:{event_id}` (o, sin él, `didit:{session_id}:{status}:{created_at}`) → 200.
 *
 * En los logs, solo el `session_id` y el estado.
 */
import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { VERIFICACION_WEBHOOK_MAX_BYTES, VERIFICACION_WEBHOOK_VENTANA_S } from "@/config/constants";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";

import type { ConfigWebhookDidit } from "../didit-config";

import { estadoDeDidit, EstadoDiditDesconocido } from "./didit";

export const TIPO_JOB_VERIFICACION = "VERIFICACION_SINCRONIZAR";

/** Los estados que traen algo que aplicar. Not Started / In Progress no encolan (cada job es una llamada). */
const CON_DECISION = new Set([
  "EN_REVISION",
  "REENVIADA",
  "APROBADA",
  "RECHAZADA",
  "CADUCADA",
  "ABANDONADA",
  "DOCUMENTO_CADUCADO",
]);

export type ResultadoWebhook =
  { status: 200; resultado: string } | { status: 401 | 413 | 503; resultado: string };

/** HMAC-SHA256 en hex de `cuerpo` con `secreto`. */
export function firmaDe(cuerpo: Uint8Array, secreto: string): string {
  return createHmac("sha256", secreto).update(cuerpo).digest("hex");
}

/** Compara dos firmas en hex en tiempo constante. Un largo distinto no coincide, y no lanza. */
function mismaFirma(recibida: string | null, esperada: string): boolean {
  if (!recibida) return false;
  const a = Buffer.from(recibida.trim().toLowerCase(), "utf8");
  const b = Buffer.from(esperada, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** ¿Lo firmó quien tiene el secreto (o el anterior, durante una rotación)? Sobre los bytes crudos. */
export function firmaValida(
  cuerpo: Uint8Array,
  cabeceras: { firma: string | null; firmaAnterior: string | null },
  config: Pick<ConfigWebhookDidit, "secreto" | "secretoAnterior">,
): boolean {
  if (mismaFirma(cabeceras.firma, firmaDe(cuerpo, config.secreto))) return true;
  if (!config.secretoAnterior) return false;
  return mismaFirma(cabeceras.firmaAnterior, firmaDe(cuerpo, config.secretoAnterior));
}

const textoDe = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : null;

export async function procesarWebhookDidit(
  db: PrismaClient,
  config: ConfigWebhookDidit | null,
  entrada: { cuerpo: Uint8Array; cabeceras: Headers },
  ahora: Date,
): Promise<ResultadoWebhook> {
  if (!config) return { status: 503, resultado: "sin_configuracion" };
  if (entrada.cuerpo.byteLength > VERIFICACION_WEBHOOK_MAX_BYTES) {
    return { status: 413, resultado: "demasiado_grande" };
  }

  const cabeceraTs = entrada.cabeceras.get("x-timestamp");
  if (!cabeceraTs) return { status: 401, resultado: "sin_timestamp" };
  const firmada = firmaValida(
    entrada.cuerpo,
    {
      firma: entrada.cabeceras.get("x-signature"),
      firmaAnterior: entrada.cabeceras.get("x-signature-previous"),
    },
    config,
  );
  if (!firmada) return { status: 401, resultado: "firma_invalida" };

  let evento: Record<string, unknown>;
  try {
    const parseado: unknown = JSON.parse(Buffer.from(entrada.cuerpo).toString("utf8"));
    if (typeof parseado !== "object" || parseado === null) {
      return { status: 401, resultado: "cuerpo_invalido" };
    }
    evento = parseado as Record<string, unknown>;
  } catch {
    return { status: 401, resultado: "cuerpo_invalido" };
  }

  // El `timestamp` del CUERPO va firmado; el de la cabecera, quizá no. Tienen que ser el mismo, y la
  // ventana se mide sobre el firmado.
  const ts = Number(evento["timestamp"]);
  if (!Number.isFinite(ts) || ts !== Number(cabeceraTs)) {
    return { status: 401, resultado: "timestamp_distinto" };
  }
  if (Math.abs(ahora.getTime() / 1000 - ts) > VERIFICACION_WEBHOOK_VENTANA_S) {
    return { status: 401, resultado: "timestamp_fuera_de_ventana" };
  }

  const sessionId = textoDe(evento["session_id"]);
  if (evento["environment"] !== config.entorno || evento["application_id"] !== config.appId) {
    console.warn(
      `[verificacion] webhook de otro entorno o aplicación (sesión ${sessionId ?? "?"})`,
    );
    return { status: 200, resultado: "otro_entorno" };
  }
  if (evento["webhook_type"] !== "status.updated" || !sessionId) {
    return { status: 200, resultado: "otro_tipo" };
  }

  let estado: string;
  try {
    estado = estadoDeDidit(evento["status"], sessionId);
  } catch (e) {
    if (e instanceof EstadoDiditDesconocido) {
      console.error(`[verificacion] estado desconocido en la sesión ${sessionId}`);
      return { status: 200, resultado: "estado_desconocido" };
    }
    throw e;
  }
  if (!CON_DECISION.has(estado)) return { status: 200, resultado: "sin_decision" };

  const fila = await db.verificacionIdentidad.findUnique({
    where: { diditSessionId: sessionId },
    select: { id: true, userId: true },
  });
  if (!fila) return { status: 200, resultado: "sesion_desconocida" };
  if (evento["vendor_data"] !== fila.userId) {
    console.warn(`[verificacion] la sesión ${sessionId} no es de quien dice el webhook`);
    return { status: 200, resultado: "otro_usuario" };
  }

  const eventId = textoDe(evento["event_id"]);
  const clave = eventId
    ? `didit:${eventId}`
    : `didit:${sessionId}:${String(evento["status"])}:${textoDe(evento["created_at"]) ?? "?"}`;
  try {
    await db.job.create({
      data: {
        type: TIPO_JOB_VERIFICACION,
        // SOLO el id de nuestra fila: el cuerpo trae la decisión entera y no se guarda.
        payload: { verificacionId: fila.id },
        runAt: ahora,
        idempotencyKey: clave,
      },
    });
  } catch (e) {
    // El mismo evento otra vez (reintento de Didit): ya está encolado.
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
  console.log(`[verificacion] webhook de la sesión ${sessionId}: ${estado}`);
  return { status: 200, resultado: "encolado" };
}
