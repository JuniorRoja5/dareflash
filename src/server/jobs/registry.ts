/**
 * REGISTRO de tipos de job: cada tipo declara su handler y —lo importante— su POLITICA DE
 * REAPER, junto a la definicion del tipo (no como constante global). Razon: distintos tipos
 * necesitan la respuesta contraria ante un worker caido a media ejecucion.
 *
 *  - "FAIL":    a FAILED, NO reencolar. Para efectos externos que NO son idempotentes de
 *               verdad. SEND_EMAIL: sobre SMTP no hay exactly-once; reencolar un envio a
 *               medias = correo DUPLICADO, peor que una perdida recuperable con "reenviar".
 *  - "REQUEUE": devolver a PENDING SIEMPRE. Para trabajos idempotentes de verdad (por
 *               idempotencyKey), donde perder el efecto es inaceptable (ledgers, Fase 7).
 *
 * Los handlers reciben el `payload` del job. Deben LANZAR en caso de fallo (el runner decide
 * reintento con backoff o FAILED). El registro se construye con sus dependencias (el
 * adaptador de correo) para poder inyectar un doble en los tests.
 */
import { z } from "zod";

import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { JobModel } from "@/generated/prisma/models";
import type { EmailAdapter, EmailMessage } from "@/server/email/adapter";
import { encolarTramo, repartirAnuncio } from "@/server/services/anuncios";
import type { ClienteBunny, ConfigBunny } from "@/server/services/bunny";
import type { ClienteDidit, ConfigDidit } from "@/server/services/didit";
import { sincronizarVerificacion } from "@/server/services/verificacion-sincronizar";
import { repartirAvisoAutoOculto } from "@/server/services/ocultado-automatico";
import { encolarTramoSemanal, repartirBoostSemanal } from "@/server/services/vip-boost-semanal";

export type PoliticaReaper = "FAIL" | "REQUEUE";

/** Payload del job BUNNY_DELETE_VIDEO: solo el GUID del objeto en Bunny (no dato personal). */
const BunnyDeletePayloadSchema = z.object({ bunnyVideoId: z.string().min(1) });

/** Payload del job FANOUT_ANUNCIO: el anuncio y, en las continuaciones, el cursor del tramo. */
const FanoutPayloadSchema = z.object({
  announcementId: z.string().min(1),
  desde: z.string().min(1).optional(),
});

/** Payload del regalo semanal: la SEMANA ISO y, en las continuaciones, el cursor del tramo. */
const VipBoostPayloadSchema = z.object({
  semana: z.string().min(1),
  desde: z.string().min(1).optional(),
});

/** Payload del aviso de auto-ocultado: QUÉ se escondió. Nada del contenido ni de quién denunció. */
/**
 * Payload de la sincronización de una verificación (PV2): SOLO el id de nuestra fila. Estricto: el
 * webhook de Didit trae la decisión entera (con el documento) y nada de eso puede colarse en un Job.
 */
const VerificacionPayloadSchema = z.object({ verificacionId: z.string().min(1) }).strict();

const AutoOcultoPayloadSchema = z.object({
  targetType: z.enum(["VIDEO", "COMMENT"]),
  targetId: z.string().min(1),
});

export interface DefTipoJob {
  /** Ejecuta el trabajo. Lanza en fallo. */
  handler: (job: JobModel) => Promise<void>;
  /** Que hace el reaper si este tipo queda colgado (worker muerto a media ejecucion). */
  reaper: PoliticaReaper;
  /**
   * Tope del backoff entre reintentos para este tipo. SEND_EMAIL lo baja a minutos: un correo
   * de verificacion que llega horas tarde ya no sirve (el usuario se fue). Por defecto 6 h.
   */
  backoffTopeMs?: number;
  /**
   * Resumen NO sensible a conservar en el payload si el job acaba en FAILED, para saber a
   * quien afecto (reenvio manual). NUNCA el enlace/token, solo lo justo para identificar.
   */
  resumenFallo?: (job: JobModel) => Prisma.InputJsonValue | null;
}

export type Registro = Record<string, DefTipoJob>;

export interface DepsRegistro {
  /** La BD, para los jobs que escriben en ella (el reparto de anuncios). */
  db: PrismaClient;
  emailAdapter: EmailAdapter;
  /** Cliente de Bunny + su config (libraryId/apiKey) para el borrado del objeto por la cola. */
  bunny: { cliente: ClienteBunny; config: ConfigBunny };
  /**
   * Cliente de Didit + su config (PV2), para sincronizar las verificaciones de identidad. La config se
   * lee al ejecutar (`null` = falta: el job lanza y se reintenta, nunca decide sin poder preguntar).
   */
  didit: {
    cliente: ClienteDidit;
    config: () => ConfigDidit | null;
    /** `APP_URL`, para los enlaces del correo del resultado de la verificación (PV3). */
    appUrl: () => string;
  };
  /**
   * A quién avisar de un descuadre de saldo (PRC, `LEDGER_RECONCILE`). Se lee al ejecutar; sin él, el
   * incidente se apunta y bloquea igual, y el log dice que nadie recibe el aviso.
   */
  adminEmail?: () => string | undefined;
  /** El log del worker, para los jobs que cuentan lo que han hecho (la reconciliación). */
  log?: (m: string) => void;
}

/** Construye el registro de tipos con sus dependencias. */
export function construirRegistro(deps: DepsRegistro): Registro {
  return {
    SEND_EMAIL: {
      reaper: "FAIL", // sin exactly-once sobre SMTP: reencolar = correo duplicado
      backoffTopeMs: 20 * 60_000, // 20 min: un correo de verificacion tardio no sirve
      async handler(job) {
        const message = job.payload as unknown as EmailMessage;
        await deps.emailAdapter.send(message);
      },
      // Conserva SOLO el destinatario (para reenviar a mano), nunca el enlace/token del cuerpo.
      resumenFallo(job) {
        const message = job.payload as unknown as EmailMessage | null;
        return message?.to ? { to: message.to } : null;
      },
    },

    /**
     * Borra el objeto en Bunny cuando el DUEÑO borro su video (la fila ya quedo REMOVED en la ruta).
     * IDEMPOTENTE: un 404 de Bunny (BunnyNotFoundError) significa "ya no existe" -> EXITO, sin
     * reintento; encolar/procesar dos veces el mismo GUID no rompe nada. Un fallo de RED/HTTP se
     * PROPAGA (throw) y el runner reintenta con backoff (REQUEUE); si se agota, el Job queda FAILED
     * y VISIBLE (el objeto NO se pierde en silencio, a diferencia del best-effort inline anterior).
     * NO depende del barrido de huerfanos, que CONSERVA los REMOVED (moderacion, Parte B).
     */
    BUNNY_DELETE_VIDEO: {
      reaper: "REQUEUE", // idempotente de verdad: si el worker cae a media, reintentar es seguro
      async handler(job) {
        const { bunnyVideoId } = BunnyDeletePayloadSchema.parse(job.payload);
        // `deleteVideo` trata el 404 como EXITO (idempotente): borrar un objeto ausente ya cumple el
        // objetivo. Un fallo de RED/HTTP se PROPAGA y el runner lo reintenta (backoff) hasta FAILED.
        await deps.bunny.cliente.deleteVideo({
          libraryId: deps.bunny.config.libraryId,
          apiKey: deps.bunny.config.apiKey,
          videoId: bunnyVideoId,
        });
      },
      // Si acaba en FAILED, conserva el GUID (interno, no personal) para saber que objeto quedo sin borrar.
      resumenFallo(job) {
        const p = BunnyDeletePayloadSchema.safeParse(job.payload);
        return p.success ? { bunnyVideoId: p.data.bunnyVideoId } : null;
      },
    },

    /**
     * Reparte un anuncio del panel: un TRAMO de la audiencia por keyset, con INSERT IGNORE de los avisos
     * sobre la UNIQUE de Notification. REQUEUE, al contrario que SEND_EMAIL: esto escribe en NUESTRA BD
     * y es idempotente de verdad, así que reintentar (o reanudar tras una caída) es seguro y deseable —
     * quien ya lo tenía no recibe otro—. Si queda audiencia, encola el tramo siguiente con su cursor.
     */
    FANOUT_ANUNCIO: {
      reaper: "REQUEUE",
      async handler(job) {
        const { announcementId, desde } = FanoutPayloadSchema.parse(job.payload);
        const tramo = await repartirAnuncio(deps.db, announcementId, desde ?? null);
        if (tramo.siguiente) await encolarTramo(deps.db, announcementId, tramo.siguiente);
      },
      // Si acaba en FAILED, conserva a qué anuncio y a qué tramo afectaba (ids internos, no personales).
      resumenFallo(job) {
        const p = FanoutPayloadSchema.safeParse(job.payload);
        return p.success
          ? {
              announcementId: p.data.announcementId,
              ...(p.data.desde ? { desde: p.data.desde } : {}),
            }
          : null;
      },
    },

    /**
     * EL REGALO SEMANAL DEL VIP: un TRAMO de los VIP activos, +1 boost a cada uno. REQUEUE, por lo
     * mismo que el fan-out del anuncio y con más razón: la idempotencia no es "no duplica por
     * suerte", es la `idempotencyKey` por (persona, semana) en el ledger. Reintentar un tramo que
     * ya acreditó a medias no da un segundo boost a nadie; NO reintentarlo sí dejaría gente sin su
     * beneficio, que es el fallo que importa.
     *
     * Si queda audiencia, encola la continuación con su cursor — y esa también tiene su clave, así
     * que re-ejecutar este tramo no encola dos.
     */
    VIP_BOOST_SEMANAL: {
      reaper: "REQUEUE",
      async handler(job) {
        const { semana, desde } = VipBoostPayloadSchema.parse(job.payload);
        const tramo = await repartirBoostSemanal(deps.db, { semana, desde: desde ?? null });
        if (tramo.siguiente) await encolarTramoSemanal(deps.db, semana, tramo.siguiente);
      },
      // Si acaba en FAILED, conserva QUÉ semana y QUÉ tramo quedó sin repartir. Ni un id de
      // persona: el cursor es un `User.id`, que es interno, pero el resumen se queda en la semana.
      resumenFallo(job) {
        const p = VipBoostPayloadSchema.safeParse(job.payload);
        return p.success ? { semana: p.data.semana, continuacion: Boolean(p.data.desde) } : null;
      },
    },

    /**
     * LA RECONCILIACIÓN DE SALDOS (PRC), una vez al día: cada saldo contra su ledger. Solo LEE; lo que
     * escribe son sus incidentes (`DescuadreSaldo`) y sus correos, los dos con su clave. REQUEUE:
     * re-ejecutarla no duplica nada (un incidente abierto no se abre dos veces; el correo lleva el id
     * del incidente), y perderla sí dolería: un descuadre que nadie mira sigue dejando cobrar.
     */
    LEDGER_RECONCILE: {
      reaper: "REQUEUE",
      async handler() {
        const { reconciliarSaldos } = await import("@/server/services/reconciliacion-saldos");
        await reconciliarSaldos(deps.db, {
          ahora: new Date(),
          adminEmail: deps.adminEmail?.(),
          log: deps.log,
        });
      },
    },

    /**
     * Avisa al equipo de que el umbral de denuncias ha escondido algo. REQUEUE: escribe en NUESTRA
     * BD con INSERT IGNORE sobre la UNIQUE de Notification, así que reintentarlo no duplica avisos
     * y perder el efecto sí dolería — un contenido escondido del que nadie se entera se queda
     * escondido para siempre, que es justo lo contrario de una revisión pendiente.
     *
     * Y por eso el aviso va AQUÍ y no dentro de la transacción del ocultado: si reventara, lo que
     * no puede caerse es el ocultado.
     */
    AVISO_AUTO_OCULTO: {
      reaper: "REQUEUE",
      async handler(job) {
        const objeto = AutoOcultoPayloadSchema.parse(job.payload);
        await repartirAvisoAutoOculto(deps.db, objeto);
      },
      // Si acaba en FAILED, conserva QUÉ quedó sin avisar (ids internos, no personales).
      resumenFallo(job) {
        const p = AutoOcultoPayloadSchema.safeParse(job.payload);
        return p.success ? { targetType: p.data.targetType, targetId: p.data.targetId } : null;
      },
    },

    /**
     * Sincroniza UNA verificación de identidad con Didit (PV2): lee la decisión con un GET y aplica lo
     * que diga EN ESE MOMENTO (ver `services/verificacion-sincronizar`). REQUEUE: idempotente de verdad
     * (GET + escrituras condicionadas + DELETE con el 404 como hecho).
     */
    VERIFICACION_SINCRONIZAR: {
      reaper: "REQUEUE",
      async handler(job) {
        const { verificacionId } = VerificacionPayloadSchema.parse(job.payload);
        const config = deps.didit.config();
        if (!config)
          throw new Error("Didit sin configurar: no se puede sincronizar la verificación");
        await sincronizarVerificacion(
          deps.db,
          { cliente: deps.didit.cliente, config, appUrl: deps.didit.appUrl() },
          verificacionId,
          new Date(),
        );
      },
      // Si acaba en FAILED, conserva SOLO el id de nuestra fila (interno, no personal).
      resumenFallo(job) {
        const p = VerificacionPayloadSchema.safeParse(job.payload);
        return p.success ? { verificacionId: p.data.verificacionId } : null;
      },
    },
  };
}
