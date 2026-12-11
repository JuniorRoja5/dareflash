/**
 * RUNNER de la cola de trabajos: sondea la tabla `Job` (fuente de verdad), reclama un lote
 * con `claimJobs` (UPDATE atomico, sin duplicados) y despacha cada job a su handler del
 * registro. Fallo -> reintento con backoff+jitter hasta agotar -> FAILED. Un reaper recupera
 * los jobs que quedaron RUNNING por un worker caido, segun la politica de CADA tipo.
 *
 * NO usa Redis: con MariaDB como fuente de verdad, el sondeo basta. El despertador del confirm
 * (event-kick) es TAMBIEN MariaDB: una marca en SystemState que la ruta de subida escribe al crear
 * la fila fuerza un barrido en el siguiente tick, sin sondear Bunny en vacio (ver el bucle).
 */
import {
  AFORO_MATERIALIZAR_CADENCIA_MS,
  LATIDO_WORKER_CADENCIA_MS,
  PUBLICIDAD_COBRO_CADENCIA_MS,
  PUBLICIDAD_METRICAS_CADENCIA_MS,
  CONFIRM_CADENCIA_ACTIVO_MS,
  CONFIRM_CADENCIA_REPOSO_MS,
  CONFIRM_WAKE_KEY,
  JOB_DONE_RETENTION_DAYS,
  CPU_MUESTRA_CADA_MS,
  JOB_FAILED_ALERT_THRESHOLD,
  JOB_FAILED_RETENTION_DAYS,
  RATE_LIMIT_PURGE_RETENER_MS,
  RECALCULO_SCORES_CADENCIA_MS,
  RECON_CADENCIA_MS,
  RECON_CONTADORES_CADENCIA_MS,
  VERIFICACION_RECONCILIACION_CADENCIA_MS,
  RETO_BORRADO_CADENCIA_MS,
  RETO_CIERRE_CADENCIA_MS,
  RECON_HUERFANOS_CADENCIA_MS,
  RECON_PUBLICADOS_CADENCIA_MS,
  VIP_BOOST_SEMANAL_CADENCIA_MS,
  VOTO_IPHASH_RETENCION_MS,
} from "@/config/constants";
import { Prisma } from "@/generated/prisma/client";
import type { PrismaClient } from "@/generated/prisma/client";
import { purgeExpiredSessions } from "@/server/auth/session";
import type { EmailAdapter } from "@/server/email/adapter";
import { sanearError } from "@/server/observability/sanitize-error";
import { claimJobs } from "@/server/services/jobs";
import { purgarIpHashDeVotos } from "@/server/services/votes";
import type { ResultadoContadores } from "@/server/services/reconciliacion-contadores";
import type { ResultadoHuerfanos } from "@/server/services/reconciliacion-huerfanos";
import type { ResultadoPublicados } from "@/server/services/reconciliacion-publicados";
import type { ResultadoRecalculo } from "@/server/services/recalculo-scores";
import { escribirEstado, leerEstado } from "@/server/services/system-state";

import { analizarTablasDelFeed, diaYHoraEnMadrid, tocaAnalizar } from "./analizar-tablas";
import { avisarSiCargaAlta, VigilanteCapacidad } from "./aviso-capacidad";
import { avisarConHisteresis } from "./aviso-histeresis";
import { cadenciaConfirmMs, type ResultadoConfirm } from "@/server/services/video-confirmacion";
import type { ResultadoReconciliacion } from "@/server/services/video-reconciliacion";

import type { Registro } from "./registry";
import { MARCA } from "@/config/marca";
import { proximaRevisionCopias } from "@/lib/copias";

/** Timeout de UN handler. INVARIANTE: debe ser < REAPER_UMBRAL_MS (ver validarInvarianteReaper). */
export const JOB_TIMEOUT_MS = Number(process.env["JOB_TIMEOUT_MS"] ?? String(60 * 1000)); // 60 s
/** El reaper recupera jobs RUNNING mas viejos que esto (worker caido a media ejecucion). */
export const REAPER_UMBRAL_MS = Number(
  process.env["JOB_REAPER_UMBRAL_MS"] ?? String(10 * 60 * 1000),
); // 10 min
/** Tope por defecto del backoff (los tipos pueden acortarlo; SEND_EMAIL lo baja mucho). */
export const TOPE_BACKOFF_DEFECTO_MS = 6 * 60 * 60_000; // 6 h
/** Cota del findMany del reaper: no cargar miles de filas colgadas en memoria. */
const REAPER_LOTE = 1000;
/** Tamano de LOTE de las purgas (RateLimit/Job): un DELETE de millones de filas bloquea la
 *  tabla y tumba los logins. Se borra en tandas de este tamano hasta drenar (o hasta el tope). */
const PURGA_LOTE = 1000;
/** Tope de tandas por CICLO de purga (backstop anti-bucle). Si se alcanza, NO se drenó todo:
 *  se registra y se sigue en el proximo ciclo (nada de tope silencioso). */
const PURGA_MAX_TANDAS = 1000;
/** Clave en SystemState de la histeresis del aviso de FAILED (ver `avisarSiFallidos`). */
const CLAVE_AVISO_FAILED = "aviso:job_failed";
/** Ultimo DIA (Europe/Madrid) en que se recalcularon las estadisticas del feed. */
const CLAVE_ANALYZE = "analyze:feed";
// (Los estados "armado"/"disparado" y su logica viven en `./aviso-histeresis`, compartidos con el
// aviso de capacidad.)

/**
 * INVARIANTE CRITICO: el timeout de un job debe ser SIEMPRE menor que el umbral del reaper.
 * Si un job puede correr 15 min y el reaper recupera a los 10, habria DOS ejecuciones del
 * mismo job a la vez. Se valida al arrancar el worker y en un test.
 */
export function validarInvarianteReaper(jobTimeoutMs: number, reaperUmbralMs: number): void {
  if (jobTimeoutMs >= reaperUmbralMs) {
    throw new Error(
      `Invariante rota: JOB_TIMEOUT_MS (${jobTimeoutMs}) debe ser < REAPER_UMBRAL_MS ` +
        `(${reaperUmbralMs}); si no, el reaper recuperaria un job que AUN corre -> doble ejecucion.`,
    );
  }
}

/**
 * Backoff exponencial acotado + JITTER +-20%. Sin jitter, si 20 correos fallan por la misma
 * caida del SMTP reintentan todos a la vez y vuelven a tumbarlo. Base 1m, 5m, 25m... con TOPE
 * configurable por tipo (SEND_EMAIL lo baja a minutos: un correo que llega 9 h tarde no sirve).
 */
export function backoffMs(
  attempts: number,
  topeMs: number = TOPE_BACKOFF_DEFECTO_MS,
  aleatorio: () => number = Math.random,
): number {
  const base = Math.min(5 ** (attempts - 1) * 60_000, topeMs);
  const jitter = 0.8 + aleatorio() * 0.4; // +-20%
  return Math.round(base * jitter);
}

/** Timeout del handler que MARCA el error como ambiguo (`code: JOB_TIMEOUT`): puede haber
 *  ocurrido el efecto. Es una RED de seguridad; el abort real lo hace el propio transporte. */
function conTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_r, reject) =>
      setTimeout(() => {
        const e = new Error(
          "JOB_TIMEOUT: el handler no termino a tiempo (efecto posiblemente en vuelo)",
        );
        (e as { code?: string }).code = "JOB_TIMEOUT";
        reject(e);
      }, ms),
    ),
  ]);
}

/** Fases SMTP (nodemailer `error.command`) ANTERIORES al envio de los datos: si el fallo
 *  ocurrio aqui, el correo NO salio -> reintentar es seguro. La autenticacion va aparte
 *  (`esFaseAuth`), porque nodemailer no la escribe como "AUTH" sino con el metodo detras. */
const FASES_LIMPIAS = new Set([
  "CONN",
  "EHLO",
  "HELO",
  "LHLO",
  "STARTTLS",
  "RSET",
  "MAIL FROM",
  "RCPT TO",
]);

/** "AUTH" y cualquier "AUTH <metodo>" ("AUTH LOGIN", "AUTH PLAIN", "AUTH CRAM-MD5", "AUTH XOAUTH2", o
 *  "AUTH " con el metodo vacio): por PREFIJO, no por lista de metodos, porque nodemailer lo compone
 *  como `'AUTH ' + metodo` y un metodo nuevo no puede volver a caer en AMBIGUO por no estar listado. */
function esFaseAuth(command: string): boolean {
  return command === "AUTH" || command.startsWith("AUTH ");
}

/**
 * ¿El fallo es AMBIGUO (el efecto PUDO ocurrir)? Los dos costes enfrentados: clasificar mal como
 * AMBIGUO un correo que NO salio -> se pierde (recuperable con "reenviar"); clasificar mal como
 * LIMPIO uno que SI salio -> se reintenta y llega DUPLICADO. Para SEND_EMAIL preferimos no
 * duplicar, PERO sin anular el reintento en el corte transitorio (el fallo mas comun).
 *
 * Criterio: LIMPIO solo con SEÑAL POSITIVA de que no salio, no por ausencia de senal. Se mira la
 * FASE (nodemailer `error.command`), no el `code`: un mismo ETIMEDOUT es de CONEXION (no salio ->
 * limpio) o de DATA (pudo salir -> ambiguo).
 *  - CONN/EHLO/HELO/LHLO/STARTTLS/AUTH…/RSET/MAIL FROM/RCPT TO -> antes de los datos: LIMPIO,
 *    reintentar con backoff. Ahi no ha salido ni un byte del mensaje, asi que reintentar no puede
 *    duplicar nada.
 *  - DATA, el punto final, o SIN `command` -> AMBIGUO, aplicar la politica del tipo.
 *  - "API" (errores LOCALES antes de conectar: sin credenciales, sin destinatarios, mensaje vacio)
 *    -> AMBIGUO -> FAILED: reintentar no los arregla, solo retrasa verlos.
 *  - JOB_TIMEOUT (la red de seguridad) -> AMBIGUO siempre: ahi no sabemos en que fase estaba.
 * Ante la duda, AMBIGUO. Antes de "simplificar" esto, entender por que esta asi.
 *
 * EL FALLO QUE ESTO CORRIGE (PNX, 2026-12-11): la lista decia "AUTH" a secas y nodemailer escribe
 * "AUTH LOGIN"/"AUTH PLAIN"/…; tampoco estaba "STARTTLS" (el 587 lo exige). Un 454 temporal al
 * iniciar sesion o al subir a TLS dejaba el SEND_EMAIL en FAILED: se perdian los correos de
 * verificacion, desbloqueo y recuperacion de esa ventana. Las fases que nodemailer puede escribir
 * estan censadas en `tests/worker-fases-smtp.test.ts`: una nueva, sin clasificar, es rojo.
 */
export function esAmbiguo(e: unknown): boolean {
  if (!(e instanceof Error)) return true; // sin senal -> ambiguo
  if ((e as { code?: unknown }).code === "JOB_TIMEOUT") return true; // no sabemos la fase
  const command = (e as { command?: unknown }).command;
  if (typeof command === "string" && (FASES_LIMPIAS.has(command) || esFaseAuth(command))) {
    return false; // no salio
  }
  return true; // DATA, punto final, o sin command -> ambiguo
}

// `sanearError` se movio a `@/server/observability/sanitize-error` (lo usan el worker y las rutas).
// Se re-exporta para no romper importadores (p.ej. tests/worker.test.ts).
export { sanearError };

export interface LoteResultado {
  hechos: number;
  fallidos: number;
  liberados: number;
}

export interface ProcesarLoteInput {
  workerToken: string;
  limit: number;
  now?: Date;
  /** Timeout del handler (override para tests). */
  jobTimeoutMs?: number;
  /** Inyectable para tests del jitter. */
  aleatorio?: () => number;
  /** Apagado limpio: si pasa a true, se libera el RESTO del lote a PENDING (no se deja RUNNING). */
  parar?: () => boolean;
  /** Log operativo por trabajo (tipo, id, resultado, duracion). NUNCA datos sensibles. */
  log?: (m: string) => void;
}

/**
 * Reclama un lote y despacha cada job. Entre trabajos comprueba `parar` (apagado limpio):
 * libera los NO procesados a PENDING —no los deja RUNNING esperando al reaper—. DONE borra el
 * payload; el fallo se clasifica (ver mas abajo) en reintento con backoff o FAILED.
 */
export async function procesarLote(
  db: PrismaClient,
  registro: Registro,
  input: ProcesarLoteInput,
): Promise<LoteResultado> {
  const now = input.now ?? new Date();
  const timeout = input.jobTimeoutMs ?? JOB_TIMEOUT_MS;
  const jobs = await claimJobs(db, { workerToken: input.workerToken, limit: input.limit, now });

  let hechos = 0;
  let fallidos = 0;
  let liberados = 0;

  // Una linea por trabajo procesado: tipo, id, resultado, duracion. Sin payload/token/correo.
  const registrar = (job: { type: string; id: string }, resultado: string, durMs: number): void =>
    input.log?.(`[worker] job type=${job.type} id=${job.id} resultado=${resultado} dur=${durMs}ms`);

  for (let i = 0; i < jobs.length; i += 1) {
    // Apagado limpio: liberar el resto del lote (incl. este) a PENDING y salir del lote.
    if (input.parar?.()) {
      const resto = jobs.slice(i).map((j) => j.id);
      const r = await db.job.updateMany({
        where: { id: { in: resto }, status: "RUNNING" },
        data: { status: "PENDING", lockedBy: null, lockedAt: null },
      });
      liberados = r.count;
      break;
    }

    const job = jobs[i]!;
    const def = registro[job.type];
    if (!def) {
      await db.job.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          lockedBy: null,
          lastError: `tipo de job desconocido: ${job.type}`,
        },
      });
      registrar(job, "DESCONOCIDO", 0);
      fallidos += 1;
      continue;
    }

    const t0 = Date.now();
    try {
      await conTimeout(def.handler(job), timeout);
      await db.job.update({
        where: { id: job.id },
        // Borrar el payload: puede llevar enlace/token, no debe quedar retenido.
        data: { status: "DONE", payload: Prisma.DbNull, lockedBy: null },
      });
      hechos += 1;
      registrar(job, "DONE", Date.now() - t0);
    } catch (e) {
      const lastError = sanearError(e);
      // Fallo AMBIGUO (timeout: el efecto pudo ocurrir) sobre un tipo con politica FAIL:
      // aplicamos la MISMA politica que el reaper (SEND_EMAIL). Reintentar arriesgaria un
      // duplicado. Un fallo LIMPIO (conexion/auth/DNS: no salio) o un tipo REQUEUE (idempotente)
      // se reintenta con backoff.
      if (esAmbiguo(e) && def.reaper === "FAIL") {
        await db.job.update({
          where: { id: job.id },
          data: {
            status: "FAILED",
            attempts: job.attempts + 1,
            lockedBy: null,
            lastError: `ambiguo, posible efecto: ${lastError}`,
            payload: def.resumenFallo?.(job) ?? Prisma.DbNull,
          },
        });
        fallidos += 1;
        registrar(job, "FAILED", Date.now() - t0);
        continue;
      }

      const attempts = job.attempts + 1;
      const agotado = attempts >= job.maxAttempts;
      const tope = def.backoffTopeMs ?? TOPE_BACKOFF_DEFECTO_MS;
      await db.job.update({
        where: { id: job.id },
        data: agotado
          ? {
              status: "FAILED",
              attempts,
              lockedBy: null,
              lastError,
              payload: def.resumenFallo?.(job) ?? Prisma.DbNull,
            }
          : {
              status: "PENDING",
              attempts,
              lockedBy: null,
              lastError,
              runAt: new Date(now.getTime() + backoffMs(attempts, tope, input.aleatorio)),
            },
      });
      fallidos += 1;
      registrar(job, agotado ? "FAILED" : "REINTENTO", Date.now() - t0);
    }
  }

  return { hechos, fallidos, liberados };
}

export interface ReaperResultado {
  reencolados: number;
  fallados: number;
}

/**
 * Recupera los jobs RUNNING mas viejos que `umbralMs` (worker caido). Aplica la politica de
 * CADA tipo: "REQUEUE" -> PENDING (reintento inmediato); "FAIL" (o tipo desconocido) -> FAILED
 * conservando el resumen no sensible. `take` acota la carga en memoria.
 */
export async function repasarColgados(
  db: PrismaClient,
  registro: Registro,
  input: { now?: Date; umbralMs?: number },
): Promise<ReaperResultado> {
  const now = input.now ?? new Date();
  const umbral = input.umbralMs ?? REAPER_UMBRAL_MS;
  const limite = new Date(now.getTime() - umbral);

  const colgados = await db.job.findMany({
    where: { status: "RUNNING", lockedAt: { lt: limite } },
    take: REAPER_LOTE,
  });

  let reencolados = 0;
  let fallados = 0;
  for (const job of colgados) {
    const def = registro[job.type];
    if (def?.reaper === "REQUEUE") {
      await db.job.update({
        where: { id: job.id },
        data: { status: "PENDING", lockedBy: null, lockedAt: null, runAt: now },
      });
      reencolados += 1;
    } else {
      await db.job.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          lockedBy: null,
          lastError: "reaper: worker caido a media ejecucion",
          payload: def?.resumenFallo?.(job) ?? Prisma.DbNull,
        },
      });
      fallados += 1;
    }
  }
  return { reencolados, fallados };
}

/**
 * Borrado POR LOTES (DELETE ... LIMIT) hasta drenar o hasta PURGA_MAX_TANDAS. Un unico DELETE
 * de millones de filas bloquea la tabla; en tandas pequenas no. Devuelve el total borrado y si
 * se drenó del todo (para avisar si un ciclo se quedó corto, sin tope silencioso).
 * `tabla` es una union CERRADA de literales internos (nunca entrada de usuario) -> `Prisma.raw`
 * es seguro aqui; la condicion `cond` lleva sus valores parametrizados.
 */
async function borrarPorLotes(
  db: PrismaClient,
  tabla: "Job" | "RateLimit",
  cond: Prisma.Sql,
  lote: number,
): Promise<{ total: number; drenado: boolean }> {
  const n = Math.floor(lote);
  const tablaRaw = Prisma.raw(`\`${tabla}\``);
  let total = 0;
  for (let i = 0; i < PURGA_MAX_TANDAS; i += 1) {
    const borradas = await db.$executeRaw(
      Prisma.sql`DELETE FROM ${tablaRaw} WHERE ${cond} LIMIT ${Prisma.raw(String(n))}`,
    );
    total += borradas;
    if (borradas < n) return { total, drenado: true };
  }
  return { total, drenado: false };
}

/**
 * Borra los jobs DONE con mas de `dias` (por lotes). OJO: acota SOLO los DONE. Los FAILED tienen
 * su propia poda (`podarFailed`, retencion larga) porque son señal de diagnostico: no se borran
 * con este plazo. (Antes este comentario decia "la tabla no crece sin fin", cierto solo de DONE.)
 */
export async function podarDone(
  db: PrismaClient,
  input: { now?: Date; dias: number },
): Promise<{ total: number; drenado: boolean }> {
  const limite = new Date((input.now ?? new Date()).getTime() - input.dias * 24 * 60 * 60_000);
  return borrarPorLotes(
    db,
    "Job",
    Prisma.sql`\`status\` = 'DONE' AND \`createdAt\` < ${limite}`,
    PURGA_LOTE,
  );
}

/**
 * Borra los jobs FAILED con mas de `dias` (por lotes). Retencion LARGA a proposito
 * (JOB_FAILED_RETENTION_DAYS = 90): un FAILED es la señal de que algo fue mal y se conserva para
 * diagnostico. NUNCA borrado silencioso antes de plazo.
 */
export async function podarFailed(
  db: PrismaClient,
  input: { now?: Date; dias: number },
): Promise<{ total: number; drenado: boolean }> {
  const limite = new Date((input.now ?? new Date()).getTime() - input.dias * 24 * 60 * 60_000);
  return borrarPorLotes(
    db,
    "Job",
    Prisma.sql`\`status\` = 'FAILED' AND \`createdAt\` < ${limite}`,
    PURGA_LOTE,
  );
}

/**
 * Purga las ventanas de RateLimit ya CERRADAS con holgura (windowStart < now - retenerMs), por
 * lotes. NUNCA toca la ventana en curso ni la inmediatamente anterior (retenerMs > la ventana
 * mas larga): una peticion en vuelo podria estar incrementandola, y borrarla RESETEARIA el
 * limite —dejaria de proteger—. Se apoya en `@@index([windowStart])`. Devuelve cuantas borro.
 */
export async function podarRateLimit(
  db: PrismaClient,
  input: { now?: Date; retenerMs: number },
): Promise<{ total: number; drenado: boolean }> {
  const limite = new Date((input.now ?? new Date()).getTime() - input.retenerMs);
  return borrarPorLotes(db, "RateLimit", Prisma.sql`\`windowStart\` < ${limite}`, PURGA_LOTE);
}

/** Numero de jobs en FAILED (para /api/health y el log de arranque del worker). */
export function contarFallidos(db: PrismaClient): Promise<number> {
  return db.job.count({ where: { status: "FAILED" } });
}

// ── Aviso al admin por acumulacion de FAILED, con histeresis durable ─────────────────────────
// (leerEstado/escribirEstado viven ahora en @/server/services/system-state, compartidos con la ruta.)

export interface AvisoResultado {
  fallidos: number;
  enviado: boolean;
}

/**
 * AVISO al admin por acumulacion de jobs FAILED, con HISTERESIS DURABLE:
 *  - Se avisa UNA vez al CRUZAR el umbral hacia arriba; NO se reavisa mientras siga por encima
 *    (con el correo caido serian cien correos identicos en una hora, y dejarias de mirarlos).
 *  - Cuando baja por debajo del umbral, se RE-ARMA (sin correo); volver a cruzar vuelve a avisar.
 *  - El estado ("armado"/"disparado") vive en SystemState (BD), asi SOBREVIVE a un reinicio del
 *    worker; sin eso, cada reinicio reavisaria.
 * El aviso viaja DIRECTO por el adaptador SMTP, NUNCA por la cola: si lo que falla es justamente
 * el envio de correos, encolarlo lo condenaria al mismo fallo -> silencio total cuando mas falta
 * hace. Si el envio directo falla (SMTP caido) NO se marca disparado: se reintenta el proximo
 * ciclo (no hay spam: ningun correo salio).
 */
export async function avisarSiFallidos(
  db: PrismaClient,
  adapter: EmailAdapter,
  input: { now?: Date; umbral: number; adminEmail?: string; log?: (m: string) => void },
): Promise<AvisoResultado> {
  const fallidos = await contarFallidos(db);

  // LA HISTERESIS VIVE EN `aviso-histeresis`, compartida con el aviso de CAPACIDAD. Estaba escrita
  // aqui y se extrajo al aparecer el segundo aviso: sus cuatro reglas (avisar al cruzar, re-armar
  // al bajar, estado en BD para sobrevivir al reinicio, y no marcar disparado si el envio falla o
  // falta el destinatario) son faciles de equivocar y no pueden vivir en dos sitios.
  const enviado = await avisarConHisteresis(db, {
    clave: CLAVE_AVISO_FAILED,
    superado: fallidos >= input.umbral,
    mensaje: () => ({
      to: "",
      subject: `[${MARCA}] ${fallidos} trabajos en FAILED (umbral ${input.umbral})`,
      text: [
        `La cola tiene ${fallidos} trabajos en estado FAILED (umbral de aviso: ${input.umbral}).`,
        "",
        "Algo esta fallando de forma sostenida (correo, ledger u otro tipo). Revisa la cola.",
        "Este aviso NO se repite hasta que el contador baje del umbral y lo cruce de nuevo.",
      ].join("\n"),
    }),
    sinDestinatario: `[worker] AVISO (sin ADMIN_EMAIL, NO enviado): ${fallidos} jobs en FAILED (umbral ${input.umbral}).`,
    enviado: `[worker] AVISO enviado al admin (${input.adminEmail}): ${fallidos} jobs en FAILED (umbral ${input.umbral}).`,
    adapter,
    adminEmail: input.adminEmail,
    log: input.log,
  });

  return { fallidos, enviado };
}

export interface OpcionesBucle {
  workerToken: string;
  limit: number;
  intervaloMs: number;
  umbralReaperMs?: number;
  reaperCadaMs?: number;
  podaCadaMs?: number;
  doneRetenerDias?: number;
  /** Retencion de FAILED antes de purgarlos (dias). Por defecto JOB_FAILED_RETENTION_DAYS (90). */
  failedRetenerDias?: number;
  /** Holgura de RateLimit: se borran ventanas mas viejas que esto. Por defecto 2 h. */
  rateLimitRetenerMs?: number;
  /**
   * Ventana de RETENCION de la IP hasheada de los votos. Por defecto VOTO_IPHASH_RETENCION_MS
   * (90 dias). Inyectable para poder testear la caducidad sin esperar tres meses.
   */
  votoIpHashRetenerMs?: number;
  /** Cada cuanto se comprueba el aviso de FAILED. Por defecto 60 s. */
  avisoCadaMs?: number;
  /** Umbral de FAILED para avisar al admin. Por defecto JOB_FAILED_ALERT_THRESHOLD (10). */
  alertaUmbral?: number;
  /**
   * Vigilante de CPU del host para el aviso de capacidad. Sin el, no se muestrea ni se avisa —los
   * tests que no lo ejercitan no pagan por el, igual que con `confirmar`.
   */
  vigilanteCapacidad?: VigilanteCapacidad;
  /**
   * `false` apaga el recalculo nocturno de estadisticas. Solo para tests: un `ANALYZE` en medio de
   * una suite con cuatro workers sobre la misma BD es ruido que nadie pidio.
   */
  analizarTablas?: boolean;
  /** Adaptador de correo para el aviso DIRECTO (sin cola). Sin el, no se comprueba el aviso. */
  emailAdapter?: EmailAdapter;
  /** Destinatario del aviso. Sin el, el aviso se registra en el log en vez de enviarse. */
  adminEmail?: string;
  /** Log operativo (por trabajo y de las purgas/avisos). */
  log?: (m: string) => void;
  /** true -> dejar de reclamar y salir (SIGTERM). Se comprueba entre lotes Y entre trabajos. */
  parar: () => boolean;
  dormir: (ms: number) => Promise<void>;
  ahora?: () => Date;
  /**
   * Barrido de CONFIRMACION de subidas (sondeo a Bunny), en su propia cadencia adaptativa. Sin el,
   * no se confirma (p. ej. en tests que no lo ejercitan). Devuelve el resultado para la cadencia.
   */
  confirmar?: (now: Date) => Promise<ResultadoConfirm>;
  confirmActivoMs?: number;
  confirmReposoMs?: number;
  /**
   * Barrido de RECONCILIACION de subidas abandonadas (Parte A), en su propia cadencia BAJA (red de
   * seguridad, no latencia). Sin el, no se reconcilia (p. ej. en tests que no lo ejercitan).
   */
  reconciliar?: (now: Date) => Promise<ResultadoReconciliacion>;
  reconCadaMs?: number;
  /**
   * Barrido de LIMPIEZA de huerfanos en Bunny (reconciliacion Parte B, destructiva con salvaguardas),
   * cadencia BAJA propia. Sin el, no se limpia (p. ej. en tests que no lo ejercitan). Por defecto el
   * modo es dry-run (no borra) hasta que se configure RECON_HUERFANOS_MODO=borrar.
   */
  limpiarHuerfanos?: (now: Date) => Promise<ResultadoHuerfanos>;
  huerfanosCadaMs?: number;
  /**
   * BARRIDO DE PROPUESTAS DE RETO (Fase 9 · P3, `barrerPropuestas`): pasa a CADUCADA las pendientes
   * cuyo cierre ya pasó y avisa a su empresa (una vez), y borra del volumen de portadas el logo de las
   * rechazadas y caducadas. La ruta de rechazar ya borra el suyo en el acto; esto recoge las
   * caducadas y cualquier borrado que se quedó a medias. Cadencia de una hora. Sin él, no se barre
   * (tests que no lo usan).
   */
  barrerPropuestas?: (
    now: Date,
  ) => Promise<{ caducadas: number; borrados: number; sinVolumen: boolean }>;
  /**
   * Barrido de PUBLICADOS DESAPARECIDOS (reconciliacion Parte C, integridad de datos — NO destructivo:
   * degrada la fila a FAILED, no borra nada). Cadencia BAJA propia. Por defecto dry-run hasta que se
   * configure RECON_PUBLICADOS_MODO=actuar. Sin el, no se reconcilia (p. ej. en tests que no lo usan).
   */
  reconciliarPublicados?: (now: Date) => Promise<ResultadoPublicados>;
  publicadosCadaMs?: number;
  /**
   * RECALCULO del scoreAutoridad de la busqueda (usuarios y retos). Barrido de BAJA cadencia con cursor
   * keyset rotatorio. Sin el, no se recalcula (p. ej. en tests que no lo usan).
   */
  recalcularScores?: (now: Date) => Promise<ResultadoRecalculo>;
  scoresCadaMs?: number;
  /**
   * RECONCILIACION de los contadores desnormalizados (voteCount / commentCount / likeCount) contra
   * sus tablas fuente. Barrido LOCAL (sin red), cursor rotatorio, idempotente. Sin el, no se
   * reconcilian (p. ej. en tests que no lo usan).
   */
  reconciliarContadores?: (now: Date) => Promise<ResultadoContadores>;
  contadoresCadaMs?: number;
  /**
   * RECONCILIACIÓN DE LAS VERIFICACIONES DE IDENTIDAD (PV2, `reconciliarVerificaciones`): Didit solo
   * reintenta un webhook dos veces, así que un despliegue puede perder el aviso. Encola la
   * sincronización de lo atascado (sin decisión, en revisión, decidido sin borrar). Solo escribe Jobs:
   * las llamadas a Didit las hace el job. Sin él, lo que pierda su aviso se queda así.
   */
  reconciliarVerificaciones?: (now: Date) => Promise<{ encolados: number }>;
  verificacionesCadaMs?: number;
  /**
   * AFORO POR ZONA (Fase 9 · P5, `materializarAforo`): pasa los HyperLogLog de Redis de hoy y ayer a
   * `AforoZonaDia` con el recuento absoluto. Cada hora. Sin él (o sin Redis), no se materializa.
   */
  materializarAforo?: (now: Date) => Promise<{ filas: number; sinRedis: boolean }>;
  /**
   * EL COBRO DIARIO DE LA PUBLICIDAD (Fase 9 · P9, `cobrarPublicidadDeHoy`): cobra HOY a cada campaña que
   * lo ocupa y no lo ha pagado; sin saldo la pausa y avisa. Cada `PUBLICIDAD_COBRO_CADENCIA_MS`. Sin él
   * no se cobra, y como la entrega exige el cobro del día, tampoco se sirve publicidad.
   */
  /**
   * LAS CIFRAS DE LA PUBLICIDAD (Fase 9 · P10, `materializarMetricasPublicidad`): vistas y clics de hoy y
   * de ayer, de Redis a `PublicidadMetricaDia`, con el recuento absoluto. Cada
   * `PUBLICIDAD_METRICAS_CADENCIA_MS`. Sin él (o sin Redis), el informe del portal no avanza.
   */
  materializarMetricas?: (now: Date) => Promise<{ filas: number; sinRedis: boolean }>;
  /**
   * EL RESUMEN DIARIO DEL ADMIN y el aviso de la casa (Fase 9 · P12, `hacerResumenDiario`). Se le
   * pregunta cada pocos minutos; él decide si toca (una vez por día de Madrid, desde las 5). Sin él, no
   * hay resumen.
   */
  resumenDiario?: (now: Date) => Promise<{ estado: string }>;
  cobrarPublicidad?: (
    now: Date,
  ) => Promise<{ revisadas: number; cobradas: number; pausadas: number; fallos: number }>;
  /**
   * EL FICHERO DE IP (Fase 9 · P5, `revisarFicheroGeoIp`): avisa al admin, con histéresis, si falta o
   * pasa de GEOIP_DIAS_CADUCA. Una vez al día. Sin él, no se revisa.
   */
  revisarGeoIp?: (now: Date) => Promise<{ estado: { dias: number | null; viejo: boolean } }>;
  /**
   * LAS COPIAS DE LA BASE DE DATOS (PBK, `revisarCopias`): el «hombre muerto». Mira el DESTINO y avisa
   * (una vez por incidente) si la última copia tiene más de 26 h o la última prueba buena más de 8 días.
   * Al arrancar y luego cada día a `COPIAS_REVISION_HORA_UTC`; si el destino no responde, otra vez en
   * una hora. Sin él (las copias sin configurar), no se revisa.
   */
  revisarCopias?: (now: Date) => Promise<unknown>;
  /**
   * EL LATIDO (Fase 11 · worker vigilado, `anotarLatido`): que el worker vive y de qué commit es,
   * cada `LATIDO_WORKER_CADENCIA_MS`, ANTES de procesar el lote (un lote largo no lo retrasa una
   * vuelta entera). Sin él, el health no ve al worker y `deploy.sh` no da el despliegue por bueno.
   */
  latido?: (now: Date) => Promise<void>;
}

/**
 * Bucle permanente. Apagado LIMPIO: `parar` se comprueba antes de reclamar y —dentro de
 * `procesarLote`— entre trabajos, liberando a PENDING los no procesados. Asi el peor caso de
 * apagado es UN job en vuelo (JOB_TIMEOUT_MS), no lote x timeout.
 */
export async function bucleWorker(
  db: PrismaClient,
  registro: Registro,
  o: OpcionesBucle,
): Promise<void> {
  validarInvarianteReaper(JOB_TIMEOUT_MS, o.umbralReaperMs ?? REAPER_UMBRAL_MS);
  const ahora = o.ahora ?? (() => new Date());
  let ultimoReaper = 0;
  let ultimaPoda = 0;
  let ultimoAviso = 0;
  let ultimaMuestraCpu = 0;
  let ultimoAvisoCpu = 0;
  let proximoConfirm = 0;
  let proximoRecon = 0;
  let proximoHuerfanos = 0;
  let proximoPublicados = 0;
  let proximoScores = 0;
  let proximoContadores = 0;
  let proximoVerificaciones = 0;
  let proximoBorrados = 0;
  let proximoLogos = 0;
  let proximoAforo = 0;
  let proximoCobro = 0;
  let proximoMetricas = 0;
  let proximoResumen = 0;
  let proximoGeoIp = 0;
  let proximoCopias = 0;
  // Arranca en 0 igual que los demas: la primera vuelta del worker recoge lo que quedara vencido
  // mientras estaba parado, sin esperar una cadencia entera.
  let proximoCierres = 0;
  let proximoVipBoost = 0;
  let proximaReconciliacionMs = 0;
  // Ultima marca de wake HONRADA (event-kick). Comparacion por igualdad de STRING, NUNCA contra el
  // reloj: no depende de sincronia web/worker. En reinicio arranca null -> la primera marca existente
  // fuerza UN barrido (recoge PENDING previos).
  let ultimoWakeHonrado: string | null = null;

  let proximoLatido = 0;

  while (!o.parar()) {
    const t = ahora();
    // EL LATIDO, lo primero de cada vuelta que toque: es lo que el health enseña y `deploy.sh`
    // espera. Si falla (la BD caída), se dice y se sigue: el siguiente lo reintenta.
    if (o.latido && t.getTime() >= proximoLatido) {
      try {
        await o.latido(t);
      } catch (e) {
        o.log?.(`[worker] latido fallo (${sanearError(e)}); reintento en la siguiente vuelta.`);
      }
      proximoLatido = t.getTime() + LATIDO_WORKER_CADENCIA_MS;
    }

    const { hechos, fallidos } = await procesarLote(db, registro, {
      workerToken: o.workerToken,
      limit: o.limit,
      now: t,
      parar: o.parar,
      log: o.log,
    });

    if (o.parar()) break;

    if (t.getTime() - ultimoReaper >= (o.reaperCadaMs ?? 60_000)) {
      await repasarColgados(db, registro, { now: t, umbralMs: o.umbralReaperMs });
      ultimoReaper = t.getTime();
    }
    // Las TRES purgas, juntas (misma cadencia que la poda de Job): la tabla no crece sin fin.
    if (t.getTime() - ultimaPoda >= (o.podaCadaMs ?? 24 * 60 * 60_000)) {
      const done = await podarDone(db, {
        now: t,
        dias: o.doneRetenerDias ?? JOB_DONE_RETENTION_DAYS,
      });
      const rateLimit = await podarRateLimit(db, {
        now: t,
        retenerMs: o.rateLimitRetenerMs ?? RATE_LIMIT_PURGE_RETENER_MS,
      });
      const sesiones = await purgeExpiredSessions(db, t);
      // RETENCION de datos personales: la IP hasheada de los votos caduca. Va aqui, con el resto de
      // purgas y su misma cadencia, porque es lo mismo: mantenimiento periodico. NO borra votos,
      // solo pone su ipHash a NULL (ver purgarIpHashDeVotos).
      const ipVotos = await purgarIpHashDeVotos(db, {
        now: t,
        retenerMs: o.votoIpHashRetenerMs ?? VOTO_IPHASH_RETENCION_MS,
      });
      const failed = await podarFailed(db, {
        now: t,
        dias: o.failedRetenerDias ?? JOB_FAILED_RETENTION_DAYS,
      });
      o.log?.(
        `[worker] poda: DONE=${done.total} RateLimit=${rateLimit.total} ` +
          `Session=${sesiones.total} FAILED=${failed.total} ipHash-votos=${ipVotos.total}`,
      );
      // No silencioso: si alguna purga alcanzo el tope de tandas (no drenó), se DICE en el log;
      // sigue en el proximo ciclo. (Antes `drenado` se calculaba y se tiraba: comentario que
      // prometia lo que el codigo no hacia.)
      for (const [nombre, r] of [
        ["DONE", done],
        ["RateLimit", rateLimit],
        ["Session", sesiones],
        ["FAILED", failed],
        ["ipHash-votos", ipVotos],
      ] as const) {
        if (!r.drenado) {
          o.log?.(
            `[worker] poda: ${nombre} NO drenó (tope de tandas alcanzado); sigue en el proximo ciclo.`,
          );
        }
      }
      ultimaPoda = t.getTime();
    }
    // Aviso al admin por acumulacion de FAILED (directo, fuera de la cola). Cadencia propia,
    // mas frecuente que la poda: un pico de FAILED debe avisar pronto, no dentro de 24 h.
    if (o.emailAdapter && t.getTime() - ultimoAviso >= (o.avisoCadaMs ?? 60_000)) {
      await avisarSiFallidos(db, o.emailAdapter, {
        now: t,
        umbral: o.alertaUmbral ?? JOB_FAILED_ALERT_THRESHOLD,
        adminEmail: o.adminEmail,
        log: o.log,
      });
      ultimoAviso = t.getTime();
    }

    // ESTADISTICAS DEL FEED, de madrugada. El plan barato del feed depende de ellas y caducan
    // segun crecen los datos (ver `analizar-tablas`). El dia hecho vive en SystemState: comparar
    // el DIA y no un intervalo evita que tres despliegues en una jornada disparen tres escaneos.
    if (o.analizarTablas !== false && tocaAnalizar(t, await leerEstado(db, CLAVE_ANALYZE))) {
      try {
        await analizarTablasDelFeed(db, o.log);
        await escribirEstado(db, CLAVE_ANALYZE, diaYHoraEnMadrid(t).dia);
      } catch (e) {
        // Que falle el ANALYZE no puede tumbar el bucle: el feed seguira yendo lento, que es malo,
        // pero un worker caido para la cola entera es peor. Se reintenta al dia siguiente.
        o.log?.(`[worker] fallo el ANALYZE de las tablas del feed: ${sanearError(e)}`);
      }
    }

    // MUESTREO DE CPU, en su propia cadencia (30 s). Va fuera del `if` del aviso porque son dos
    // ritmos distintos: la ventana necesita una muestra cada 30 s para que diez minutos sean
    // veinte muestras, y el aviso solo mira la mediana. Leer un fichero de /proc no cuesta nada.
    if (o.vigilanteCapacidad && t.getTime() - ultimaMuestraCpu >= CPU_MUESTRA_CADA_MS) {
      await o.vigilanteCapacidad.muestrear();
      ultimaMuestraCpu = t.getTime();
    }
    // Y el aviso de capacidad, en la MISMA cadencia que el de FAILED: comparar una mediana ya
    // calculada es gratis, y así los dos avisos comparten ritmo y log.
    if (
      o.emailAdapter &&
      o.vigilanteCapacidad &&
      t.getTime() - ultimoAvisoCpu >= (o.avisoCadaMs ?? 60_000)
    ) {
      await avisarSiCargaAlta(db, o.emailAdapter, o.vigilanteCapacidad, {
        now: t,
        adminEmail: o.adminEmail,
        log: o.log,
      });
      ultimoAvisoCpu = t.getTime();
    }

    // Barrido de CONFIRMACION de subidas (sondeo a Bunny). Cadencia ADAPTATIVA propia; try/catch
    // propio para que un fallo de la API de Bunny NO rompa el bucle (como las purgas/aviso). El
    // reloj `t` es inyectable (tests).
    // El barrido dispara por el reloj adaptativo O por una marca de wake NUEVA (event-kick escrito por
    // upload-credential): la marca fuerza el barrido saltandose el reposo. Solo se lee la marca si el
    // confirm esta cableado (hay tests que no lo ejercitan).
    if (o.confirmar) {
      const wakeActual = await leerEstado(db, CONFIRM_WAKE_KEY);
      const kicked = wakeActual !== null && wakeActual !== ultimoWakeHonrado;
      if (t.getTime() >= proximoConfirm || kicked) {
        const activo = o.confirmActivoMs ?? CONFIRM_CADENCIA_ACTIVO_MS;
        const reposo = o.confirmReposoMs ?? CONFIRM_CADENCIA_REPOSO_MS;
        try {
          const r = await o.confirmar(t);
          o.log?.(
            `[worker] confirm: revisados=${r.revisados} publicados=${r.publicados} ` +
              `fallidos=${r.fallidos} pendientes=${r.pendientes}`,
          );
          proximoConfirm = t.getTime() + cadenciaConfirmMs(r.revisados > 0, activo, reposo);
        } catch (e) {
          o.log?.(`[worker] confirm: barrido fallo (${sanearError(e)}); reintento en reposo.`);
          proximoConfirm = t.getTime() + reposo;
        }
        // Marca honrada TRAS el barrido: la MISMA marca no vuelve a disparar; solo una nueva lo hara.
        ultimoWakeHonrado = wakeActual;
      }
    }

    // Barrido de RECONCILIACION de subidas abandonadas (Parte A). Cadencia BAJA y FIJA (red de
    // seguridad); try/catch propio para que un fallo de Bunny NO rompa el bucle (como el confirm).
    if (o.reconciliar && t.getTime() >= proximoRecon) {
      const cada = o.reconCadaMs ?? RECON_CADENCIA_MS;
      try {
        const r = await o.reconciliar(t);
        o.log?.(
          `[worker] reconcile: revisados=${r.revisados} rescatados=${r.rescatados} ` +
            `incompletos=${r.incompletos} fallidos=${r.fallidos} pendientes=${r.pendientes}`,
        );
      } catch (e) {
        o.log?.(`[worker] reconcile: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoRecon = t.getTime() + cada;
    }

    // Limpieza de HUERFANOS en Bunny (Parte B). Cadencia MUY BAJA (listar la biblioteca es pesado);
    // try/catch propio (un fallo de Bunny no rompe el bucle). Por defecto en dry-run (no borra).
    if (o.limpiarHuerfanos && t.getTime() >= proximoHuerfanos) {
      const cada = o.huerfanosCadaMs ?? RECON_HUERFANOS_CADENCIA_MS;
      try {
        const r = await o.limpiarHuerfanos(t);
        o.log?.(
          `[worker] huerfanos (${r.modo}): revisados=${r.revisados} candidatos=${r.candidatos} ` +
            `borrados=${r.borrados} conservados=${r.conservados}`,
        );
      } catch (e) {
        o.log?.(`[worker] huerfanos: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoHuerfanos = t.getTime() + cada;
    }

    // PUBLICADOS DESAPARECIDOS en Bunny (Parte C). Barrido INCREMENTAL (cursor rotatorio); una getVideo
    // por fila sondeada; try/catch propio; por defecto dry-run (no muta). El resumen muestra SIEMPRE el
    // modo, si el tope abortо y si el cursor reinicio (fin de tabla).
    if (o.reconciliarPublicados && t.getTime() >= proximoPublicados) {
      const cada = o.publicadosCadaMs ?? RECON_PUBLICADOS_CADENCIA_MS;
      try {
        const r = await o.reconciliarPublicados(t);
        o.log?.(
          `[worker] publicados (${r.modo}${r.abortadoPorTope ? ", ABORTADO por tope" : ""}` +
            `${r.reinicioCursor ? ", cursor REINICIADO" : ""}): revisados=${r.revisados} ` +
            `candidatos=${r.candidatos} degradados=${r.degradados} reintentos=${r.reintentos}`,
        );
      } catch (e) {
        o.log?.(`[worker] publicados: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoPublicados = t.getTime() + cada;
    }

    // RECALCULO del scoreAutoridad de la busqueda (usuarios + retos). Cadencia BAJA propia; cursor keyset
    // rotatorio; try/catch propio (un fallo no rompe el bucle). Solo LEE senales existentes y escribe la
    // columna que la busqueda ordena.
    if (o.recalcularScores && t.getTime() >= proximoScores) {
      const cada = o.scoresCadaMs ?? RECALCULO_SCORES_CADENCIA_MS;
      try {
        await o.recalcularScores(t);
      } catch (e) {
        o.log?.(`[worker] scores: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoScores = t.getTime() + cada;
    }

    // CONTADORES DESNORMALIZADOS (voteCount / commentCount / likeCount) contra sus tablas fuente.
    // Barrido LOCAL: ni una llamada de red, solo transacciones cortas contra indices. Escribe el
    // recuento ABSOLUTO, asi que es idempotente y dos pasadas seguidas no corrigen nada la segunda.
    // Se LOGuea solo cuando hay algo que corregir: un barrido limpio no tiene nada que contar, y
    // una linea por hora diciendo "0" es ruido que acaba tapando la que si importa.
    if (o.reconciliarContadores && t.getTime() >= proximoContadores) {
      const cada = o.contadoresCadaMs ?? RECON_CONTADORES_CADENCIA_MS;
      try {
        const r = await o.reconciliarContadores(t);
        const total = r.corregidos.likeCount + r.corregidos.commentCount + r.corregidos.voteCount;
        if (total > 0) {
          o.log?.(
            `[worker] contadores: corregidos likeCount=${r.corregidos.likeCount} ` +
              `commentCount=${r.corregidos.commentCount} voteCount=${r.corregidos.voteCount} ` +
              `(revisados ${r.videosRevisados} vídeos / ${r.submissionsRevisadas} participaciones)`,
          );
        }
      } catch (e) {
        o.log?.(`[worker] contadores: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoContadores = t.getTime() + cada;
    }

    // VERIFICACIONES DE IDENTIDAD atascadas (PV2): encola su sincronización. Solo escribe Jobs (las
    // llamadas a Didit las hace el job); try/catch propio, como el resto de barridos.
    if (o.reconciliarVerificaciones && t.getTime() >= proximoVerificaciones) {
      const cada = o.verificacionesCadaMs ?? VERIFICACION_RECONCILIACION_CADENCIA_MS;
      try {
        const r = await o.reconciliarVerificaciones(t);
        if (r.encolados > 0) o.log?.(`[worker] verificaciones: ${r.encolados} encoladas`);
      } catch (e) {
        o.log?.(`[worker] verificaciones: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoVerificaciones = t.getTime() + cada;
    }

    // RETOS BORRADOS cuya gracia vencio. Consumar el borrado es la unica pieza que convierte un
    // "pendiente" en definitivo; si este barrido no corre, el reto se queda en gracia para siempre y
    // el admin creeria que lo borro. No es urgente (cadencia de una hora) pero no puede faltar.
    if (t.getTime() >= proximoBorrados) {
      try {
        const { consumarBorradosVencidos } = await import("@/server/services/retos-admin");
        const { borrados } = await consumarBorradosVencidos(db, t);
        if (borrados > 0) o.log?.(`[worker] retos: borrados consumados=${borrados}`);
      } catch (e) {
        o.log?.(`[worker] retos: barrido de borrados fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoBorrados = t.getTime() + RETO_BORRADO_CADENCIA_MS;
    }

    // PROPUESTAS DE RETO (Fase 9 · P3): caducar las vencidas (y avisar) y borrar los logos que ya no
    // usa nadie. Misma cadencia que los borrados: el estado visible ya es CADUCADA sin esperar a esto;
    // lo que no puede faltar es el aviso a la empresa y que el logo no se quede en el volumen.
    if (o.barrerPropuestas && t.getTime() >= proximoLogos) {
      try {
        const r = await o.barrerPropuestas(t);
        if (r.caducadas > 0 || r.borrados > 0) {
          o.log?.(`[worker] propuestas: caducadas=${r.caducadas} logos borrados=${r.borrados}`);
        }
      } catch (e) {
        o.log?.(`[worker] propuestas: barrido fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoLogos = t.getTime() + RETO_BORRADO_CADENCIA_MS;
    }

    // AFORO POR ZONA (Fase 9 · P5): Redis -> AforoZonaDia, recuento absoluto, cada hora. Reejecutarlo
    // converge, así que una pasada perdida se recupera sola en la siguiente.
    if (o.materializarAforo && t.getTime() >= proximoAforo) {
      try {
        const r = await o.materializarAforo(t);
        if (r.filas > 0) o.log?.(`[worker] aforo: ${r.filas} zonas materializadas`);
      } catch (e) {
        o.log?.(`[worker] aforo: materializacion fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoAforo = t.getTime() + AFORO_MATERIALIZAR_CADENCIA_MS;
    }

    // EL COBRO DIARIO DE LA PUBLICIDAD (Fase 9 · P9). Cada pocos minutos, y no una vez al día: el primer
    // barrido tras las 00:00 UTC cobra a todas, y los siguientes recogen lo que se escapó. Solo cobra
    // HOY (un día pasado no se sirvió sin cobro, así que no hay nada que recuperar). Se loguea solo si
    // hizo algo: un barrido vacío cada cinco minutos sería ruido.
    if (o.cobrarPublicidad && t.getTime() >= proximoCobro) {
      try {
        const r = await o.cobrarPublicidad(t);
        if (r.cobradas > 0 || r.pausadas > 0 || r.fallos > 0) {
          o.log?.(
            `[worker] publicidad: cobradas=${r.cobradas} pausadas sin saldo=${r.pausadas} fallos=${r.fallos}`,
          );
        }
      } catch (e) {
        o.log?.(`[worker] publicidad: cobro fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoCobro = t.getTime() + PUBLICIDAD_COBRO_CADENCIA_MS;
    }

    // LAS CIFRAS DE LA PUBLICIDAD (Fase 9 · P10): Redis -> PublicidadMetricaDia, recuento absoluto.
    // Reejecutarlo converge; una pasada perdida se recupera en la siguiente (hoy y ayer cada vez).
    if (o.materializarMetricas && t.getTime() >= proximoMetricas) {
      try {
        await o.materializarMetricas(t);
      } catch (e) {
        o.log?.(`[worker] publicidad: cifras fallaron (${sanearError(e)}); reintento luego.`);
      }
      proximoMetricas = t.getTime() + PUBLICIDAD_METRICAS_CADENCIA_MS;
    }

    // EL RESUMEN DIARIO DEL ADMIN (Fase 9 · P12). Preguntar es barato (una lectura de SystemState): el
    // servicio compara el DÍA de Madrid, así que un reinicio no lo repite y un worker caído a las 5 lo
    // manda al volver.
    if (o.resumenDiario && t.getTime() >= proximoResumen) {
      try {
        const r = await o.resumenDiario(t);
        if (r.estado !== "no_toca") o.log?.(`[worker] resumen diario: ${JSON.stringify(r)}`);
      } catch (e) {
        o.log?.(`[worker] resumen diario: fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoResumen = t.getTime() + 5 * 60 * 1000;
    }

    // EL FICHERO DE IP (Fase 9 · P5): una vez al día, avisar si falta o se quedó viejo (histéresis en
    // SystemState: un aviso al cruzar, re-armado al actualizarse).
    if (o.revisarGeoIp && t.getTime() >= proximoGeoIp) {
      try {
        await o.revisarGeoIp(t);
      } catch (e) {
        o.log?.(`[worker] geoip: revision fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoGeoIp = t.getTime() + 24 * 60 * 60 * 1000;
    }

    // LAS COPIAS (PBK): el aviso si faltan. A hora FIJA (no «24 h desde el arranque»), para que una copia
    // que falta se vea esa misma mañana. Si falla (el destino no responde), se repite en una hora.
    if (o.revisarCopias && t.getTime() >= proximoCopias) {
      try {
        await o.revisarCopias(t);
        proximoCopias = proximaRevisionCopias(t).getTime();
      } catch (e) {
        o.log?.(`[worker] copias: revision fallo (${sanearError(e)}); reintento en una hora.`);
        proximoCopias = t.getTime() + 60 * 60 * 1000;
      }
    }

    // CIERRE de retos vencidos (Fase 4). Es el disparador REAL de la finalizacion: sin este barrido,
    // un reto pasa su deadline y no ocurre NADA —ni ganadores, ni puntos—, que es el estado del que
    // parte esta fase. Recoge tambien los ya cerrados cuyos puntos quedaron a medias, que es lo que
    // hace que un cierre interrumpido se repare solo en vez de perder premios para siempre.
    if (t.getTime() >= proximoCierres) {
      try {
        const { cerrarRetosVencidos } = await import("@/server/services/cierre-reto");
        const { cerrados, revisados } = await cerrarRetosVencidos(db, t);
        if (revisados > 0) o.log?.(`[worker] retos: revisados=${revisados} cerrados=${cerrados}`);
      } catch (e) {
        o.log?.(`[worker] retos: barrido de cierre fallo (${sanearError(e)}); reintento luego.`);
      }
      proximoCierres = t.getTime() + RETO_CIERRE_CADENCIA_MS;
    }

    // EL REGALO SEMANAL DEL VIP. Esto NO reparte: solo intenta ARRANCAR el reparto de la semana en
    // curso, y la clave de idempotencia del job decide si hacía falta. El reparto de verdad lo
    // hacen los tramos, que van por la cola como cualquier otro trabajo.
    //
    // No hay cron ni calendario a propósito: si el worker estuvo apagado el lunes, el primer
    // barrido al volver arranca la semana igual y nadie pierde su boost. Y dos workers a la vez
    // no arrancan dos repartos, porque la clave lleva la semana.
    if (t.getTime() >= proximoVipBoost) {
      try {
        const { arrancarRepartoSemanal } = await import("@/server/services/vip-boost-semanal");
        const { semana, arrancado } = await arrancarRepartoSemanal(db, t);
        if (arrancado) o.log?.(`[worker] vip-boost: arrancado el reparto de ${semana}`);
      } catch (e) {
        o.log?.(`[worker] vip-boost: no se pudo arrancar (${sanearError(e)}); reintento luego.`);
      }
      proximoVipBoost = t.getTime() + VIP_BOOST_SEMANAL_CADENCIA_MS;
    }

    // LA RECONCILIACIÓN DE SALDOS (PRC). Como el regalo del VIP: esto NO reconcilia, solo ENCOLA el
    // `LEDGER_RECONCILE` del día con su clave, y la UNIQUE decide si hacía falta. A hora FIJA (02:30
    // UTC, antes de la copia de las 03:15); un worker caído a esa hora lo encola al volver. Si falla
    // (la base no responde), se intenta otra vez en una hora.
    if (t.getTime() >= proximaReconciliacionMs) {
      try {
        const { encolarReconciliacion, proximaReconciliacion } =
          await import("@/server/services/reconciliacion-saldos");
        const { dia, encolado } = await encolarReconciliacion(db, t);
        if (encolado) o.log?.(`[worker] reconciliacion: encolada la del ${dia}`);
        proximaReconciliacionMs = proximaReconciliacion(t).getTime();
      } catch (e) {
        o.log?.(
          `[worker] reconciliacion: no se pudo encolar (${sanearError(e)}); reintento en una hora.`,
        );
        proximaReconciliacionMs = t.getTime() + 60 * 60 * 1000;
      }
    }

    if (o.parar()) break;
    if (hechos + fallidos === 0) await o.dormir(o.intervaloMs); // nada que hacer -> esperar
  }
}
