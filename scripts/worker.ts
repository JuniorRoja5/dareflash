/**
 * Worker permanente de la cola de trabajos. Procesa `Job` de forma continua (sondeo): hoy
 * su consecuencia visible es que los correos de verificacion (SEND_EMAIL) SALEN.
 *
 * Se ejecuta con `--conditions=react-server` para que los modulos `server-only` (prisma, env,
 * adaptador de correo) se puedan importar en un proceso Node normal (fuera de RSC):
 *   npx tsx --conditions=react-server scripts/worker.ts        (o `npm run worker`)
 *
 * Apagado LIMPIO: ante SIGTERM/SIGINT deja de reclamar nuevos trabajos, termina el lote en
 * curso y sale con 0. tini reenvia la senal en el contenedor.
 */
import "dotenv/config";

import { randomUUID } from "node:crypto";

import {
  CONFIRM_LOTE,
  RECON_HUERFANOS_GRACIA_MS,
  RECON_HUERFANOS_PAGINA,
  RECALCULO_SCORES_LOTE,
  RECON_CONTADORES_LOTE_POR_CICLO,
  VERIFICACION_RECONCILIACION_LOTE,
  RECON_PUBLICADOS_LOTE_POR_CICLO,
  RECON_PUBLICADOS_TOPE_FILAS,
  RECON_PUBLICADOS_TOPE_PCT,
  SONDEO_MAX_EDAD_MS,
  UMBRAL_ABANDONO_MS,
  VIDEO_MAX_DURATION_SEC,
} from "@/config/constants";
import { env } from "@/config/env";
import { prisma } from "@/server/db/client";
import {
  getEmailAdapter,
  mensajeSmtpIncompleto,
  variablesSmtpQueFaltan,
} from "@/server/email/adapter";
import { construirRegistro } from "@/server/jobs/registry";
import { VigilanteCapacidad } from "@/server/jobs/aviso-capacidad";
import { bucleWorker, contarFallidos } from "@/server/jobs/worker";
import { clienteBunnyReal } from "@/server/services/bunny";
import { reconciliarContadores } from "@/server/services/reconciliacion-contadores";
import { limpiarHuerfanosBunny } from "@/server/services/reconciliacion-huerfanos";
import { reconciliarPublicadosDesaparecidos } from "@/server/services/reconciliacion-publicados";
import { recalcularScoresAutoridad } from "@/server/services/recalculo-scores";
import { barrerPropuestas } from "@/server/services/retos-empresa";
import { esperarRedisListo, getRedis } from "@/server/cache/redis";
import { anotarLatido } from "@/server/services/latido-worker";
import { materializarAforo } from "@/server/services/aforo";
import { cobrarPublicidadDeHoy } from "@/server/services/publicidad-cobro";
import { materializarMetricasPublicidad } from "@/server/services/publicidad-metricas";
import { hacerResumenDiario } from "@/server/services/resumen-admin";
import { revisarFicheroGeoIp } from "@/server/services/geoip-caducidad";
import { confirmarVideosPendientes } from "@/server/services/video-confirmacion";
import { reconciliarVideosAbandonados } from "@/server/services/video-reconciliacion";
import { configDidit } from "@/server/didit-config";
import { clienteDiditReal } from "@/server/services/didit";
import { reconciliarVerificaciones } from "@/server/services/verificacion-sincronizar";
import { rellenarHuellasIban } from "@/server/titular-verificado";
import { sanearError } from "@/server/observability/sanitize-error";
import { revisarCopias } from "@/server/copias/avisos";
import { almacenDeConfig, configLecturaCopias } from "@/server/copias/config";

const LIMIT = Number(process.env["WORKER_LIMIT"] ?? "5"); // lote pequeño y secuencial
const INTERVALO_MS = Number(process.env["WORKER_INTERVALO_MS"] ?? "5000"); // sondeo 5 s

async function main(): Promise<void> {
  // Validacion al ARRANCAR (fail-fast): en produccion el remitente debe ser la cuenta
  // autenticada, o el servidor de correo rechaza. Mejor caer aqui con un mensaje claro que
  // fallar en cada envio.
  if (env.NODE_ENV !== "development" && env.SMTP_USER && env.EMAIL_FROM !== env.SMTP_USER) {
    throw new Error(
      `EMAIL_FROM (${env.EMAIL_FROM}) debe coincidir con SMTP_USER (${env.SMTP_USER}).`,
    );
  }

  // ┌─ Y SI FALTA ALGUNA VARIABLE DE SMTP, SE DICE AQUI, UNA VEZ Y CON SU NOMBRE ───────────────┐
  // │ Sin esto, el worker arranca tan contento y el fallo aparece correo a correo durante dias, │
  // │ en lineas de job fallido que nadie relaciona con una variable.                             │
  // │                                                                                            │
  // │ NO MATA EL PROCESO, y eso es deliberado: el worker tambien cierra retos, paga premios y    │
  // │ reconcilia video. Tumbarlo entero por una variable de correo cambiaria un problema de      │
  // │ entregabilidad por uno de dinero. Se grita, no se muere.                                   │
  // └────────────────────────────────────────────────────────────────────────────────────────────┘
  if (env.NODE_ENV !== "development") {
    const faltan = variablesSmtpQueFaltan(env);
    if (faltan.length > 0) console.error(`[worker] ${mensajeSmtpIncompleto(faltan)}`);
  }

  const emailAdapter = await getEmailAdapter();
  const registro = construirRegistro({
    // La BD para los jobs que escriben en ella (FANOUT_ANUNCIO).
    db: prisma,
    emailAdapter,
    // Borrado del objeto en Bunny por la cola (job BUNNY_DELETE_VIDEO): mismo cliente/credenciales
    // que confirm/reconciliacion (API key solo en servidor).
    bunny: {
      cliente: clienteBunnyReal,
      config: { libraryId: env.BUNNY_STREAM_LIBRARY_ID, apiKey: env.BUNNY_STREAM_API_KEY },
    },
    // La sincronización de las verificaciones de identidad (job VERIFICACION_SINCRONIZAR, PV2). La
    // config se lee al ejecutar: sin ella, el job lanza y se reintenta, nunca decide sin preguntar.
    didit: { cliente: clienteDiditReal, config: configDidit, appUrl: () => env.APP_URL },
    // La reconciliación de saldos (job LEDGER_RECONCILE, PRC): a quién avisar de un descuadre.
    adminEmail: () => env.ADMIN_EMAIL,
    log: (m) => console.log(m),
  });
  const workerToken = randomUUID();

  let parando = false;
  const parar = (): boolean => parando;
  // Sleep INTERRUMPIBLE: la senal lo despierta al instante para no esperar al proximo sondeo.
  let despertar: (() => void) | null = null;
  const dormir = (ms: number): Promise<void> =>
    new Promise((r) => {
      const t = setTimeout(() => {
        despertar = null;
        r();
      }, ms);
      despertar = () => {
        clearTimeout(t);
        despertar = null;
        r();
      };
    });
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      console.log(`[worker] ${sig}: dejo de reclamar y termino el lote en curso...`);
      parando = true;
      if (despertar) despertar(); // cortar la espera y salir ya
    });
  }

  const fallidosAlArrancar = await contarFallidos(prisma);
  console.log(
    `[worker] arrancando token=${workerToken} adaptador=${emailAdapter.name} ` +
      `lote=${LIMIT} intervalo=${INTERVALO_MS}ms FAILED-en-cola=${fallidosAlArrancar} ` +
      `aviso-admin=${env.ADMIN_EMAIL ?? "SIN CONFIGURAR"}`,
  );
  // Destacado EN CADA ARRANQUE (es lo que se ve al desplegar): sin ADMIN_EMAIL, el aviso de
  // acumulacion de FAILED no llega por correo. El vigilante tambien necesita quien lo vigile.
  if (!env.ADMIN_EMAIL) {
    console.warn(
      "[worker] *** ATENCION: ADMIN_EMAIL no configurada. Los avisos de acumulacion de FAILED " +
        "NO se enviaran por correo (solo se registran en el log). Configura ADMIN_EMAIL en el " +
        ".env del VPS junto a las SMTP_* para recibirlos. ***",
    );
  }

  // REDIS LISTO ANTES DE LA PRIMERA PASADA (Fase 11 · worker vigilado): el aforo y las cifras de
  // publicidad lo usan en la primera vuelta, y con la conexión aún abriéndose fallaban en CADA
  // arranque (ver `esperarRedisListo`). Con tope: sin Redis, se sigue como antes y cada tarea degrada.
  const redisListo = await esperarRedisListo();
  if (getRedis() && !redisListo) {
    console.warn("[worker] Redis no conecta en el tope; las tareas que lo usan lo reintentarán.");
  }

  // LAS HUELLAS DE IBAN DE ANTES DE LA PV4: la migración deja `ibanHuella = ''` porque SQL no puede
  // calcular el HMAC; aquí se rellenan. UNA llamada recorre todas las vacías por keyset y termina cuando
  // no encuentra más (PCK: antes el bucle paraba al rellenar cero, y un lote de ilegibles tapaba a los
  // de detrás). Un método ilegible se apunta por su id y se salta; los demás siguen. Idempotente (solo
  // toca las vacías). NO para el worker si falla algo más (la base de datos): lo grita con la clase del
  // error y sigue.
  try {
    const { rellenados, fallidos } = await rellenarHuellasIban(prisma, { ahora: new Date() });
    if (rellenados > 0) console.log(`[worker] huellas de IBAN rellenadas: ${rellenados}`);
    if (fallidos > 0) {
      console.error(
        `[worker] métodos de cobro ilegibles, sin huella: ${fallidos} (ver el panel; no se cobra con ellos)`,
      );
    }
  } catch (e) {
    console.error("[worker] no se pudieron rellenar las huellas de IBAN:", sanearError(e));
  }

  // LAS COPIAS (PBK): el worker MIRA el destino con la clave de SOLO LECTURA (`COPIAS_LECTURA_*`); la
  // de la zona y la del cifrado no le llegan (viven en secretos-bd.env). Sin ella no puede mirar si
  // existen: en producción eso es un aviso sin vigilante, y se grita en cada arranque, como ADMIN_EMAIL.
  const copias = configLecturaCopias(env);
  if (!copias && env.NODE_ENV === "production") {
    console.warn(
      "[worker] *** ATENCION: las copias de la base de datos no están configuradas (COPIAS_LECTURA_*): nadie " +
        "vigila que existan. Ver «Copias de seguridad» en el README. ***",
    );
  }

  // EL LATIDO: desde cuándo vive ESTE proceso, y de qué commit es (el de la imagen; `null` fuera de un
  // artefacto). Ver `services/latido-worker`.
  const arranque = new Date();

  await bucleWorker(prisma, registro, {
    workerToken,
    limit: LIMIT,
    intervaloMs: INTERVALO_MS,
    parar,
    dormir,
    latido: (now) =>
      anotarLatido(prisma, { commit: env.GIT_SHA ?? null, ahora: now, desde: arranque }),
    // Mantenimiento cableado: purgas (Job DONE/FAILED, RateLimit, Session) y aviso de FAILED.
    emailAdapter, // aviso DIRECTO, fuera de la cola
    adminEmail: env.ADMIN_EMAIL,
    // AVISO DE CAPACIDAD: muestrea la CPU del host (/proc/stat) y avisa al acercarse al techo
    // medido. Se construye AQUI y no dentro del bucle porque guarda la ventana de muestras en
    // memoria: una instancia por proceso, y que no la tengan los tests que no la ejercitan.
    vigilanteCapacidad: new VigilanteCapacidad(),
    // Confirmacion de subidas: sondeo a Bunny por GUID (bytes/API key solo servidor).
    confirmar: (now) =>
      confirmarVideosPendientes(
        prisma,
        clienteBunnyReal,
        { libraryId: env.BUNNY_STREAM_LIBRARY_ID, apiKey: env.BUNNY_STREAM_API_KEY },
        {
          now,
          maxEdadMs: SONDEO_MAX_EDAD_MS,
          lote: CONFIRM_LOTE,
          maxSeg: VIDEO_MAX_DURATION_SEC,
          log: (m) => console.log(m),
        },
      ),
    // Reconciliacion de subidas abandonadas: barrido de BAJA frecuencia (RECON_CADENCIA_MS por
    // defecto) que resuelve las PENDING mas viejas que el umbral de abandono. NO borra nada de Bunny.
    reconciliar: (now) =>
      reconciliarVideosAbandonados(
        prisma,
        clienteBunnyReal,
        { libraryId: env.BUNNY_STREAM_LIBRARY_ID, apiKey: env.BUNNY_STREAM_API_KEY },
        {
          now,
          maxEdadMs: UMBRAL_ABANDONO_MS,
          lote: CONFIRM_LOTE,
          maxSeg: VIDEO_MAX_DURATION_SEC,
          log: (m) => console.log(m),
        },
      ),
    // Propuestas de reto (Fase 9 · P3): pasa a CADUCADA las pendientes vencidas y avisa a su empresa,
    // y borra del volumen de portadas los logos de las rechazadas y caducadas. Caducar no depende del
    // volumen; los ficheros sí: sin él montado, no toca ninguno y lo dice en el log.
    barrerPropuestas: (now) =>
      barrerPropuestas(prisma, {
        dir: env.PORTADAS_DIR,
        ahora: now,
        appUrl: env.APP_URL,
        log: (m) => console.warn(m),
      }),
    // EL COBRO DIARIO DE LA PUBLICIDAD (Fase 9 · P9): cobra HOY a cada campaña que lo ocupa y aún no lo
    // ha pagado; sin saldo, la pausa y avisa a la empresa. Sin pagar el día, la entrega no la sirve.
    // El resumen diario del admin y el aviso de la casa (Fase 9 · P12).
    resumenDiario: (now) =>
      hacerResumenDiario(prisma, {
        redis: getRedis(),
        adapter: emailAdapter,
        adminEmail: env.ADMIN_EMAIL,
        appUrl: env.APP_URL,
        ahora: now,
        log: (m) => console.warn(m),
      }),
    // Las cifras de la publicidad (Fase 9 · P10): vistas y clics de Redis a la base, cada 10 minutos.
    materializarMetricas: (now) => materializarMetricasPublicidad(prisma, getRedis(), now),
    cobrarPublicidad: (now) =>
      cobrarPublicidadDeHoy(prisma, {
        appUrl: env.APP_URL,
        ahora: now,
        log: (m) => console.warn(m),
      }),
    // Aforo por zona (Fase 9 · P5): los HyperLogLog de Redis -> AforoZonaDia, cada hora. Sin Redis no
    // hay nada que materializar (y no falla: Redis es opcional en este despliegue).
    materializarAforo: (now) => materializarAforo(prisma, getRedis(), now),
    // El fichero de IP (Fase 9 · P5): aviso diario si falta o pasa de GEOIP_DIAS_CADUCA. El worker no
    // abre el fichero (pesa ~100 MB en memoria): solo mira su fecha.
    revisarGeoIp: (now) =>
      revisarFicheroGeoIp(prisma, {
        ruta: env.GEOIP_FICHERO,
        adapter: emailAdapter,
        adminEmail: env.ADMIN_EMAIL,
        ahora: now,
        log: (m) => console.warn(m),
      }),
    // LAS COPIAS DE LA BASE DE DATOS (PBK): el aviso si faltan, mirando el DESTINO. Sin las variables de
    // las copias no se revisa (y se dice al arrancar, más abajo).
    ...(copias
      ? {
          revisarCopias: (now: Date) =>
            revisarCopias(prisma, {
              almacen: almacenDeConfig(copias),
              ahora: now,
              adminEmail: env.ADMIN_EMAIL,
              log: (m) => console.warn(m),
            }),
        }
      : {}),
    // Limpieza de huerfanos en Bunny (Parte B, DESTRUCTIVA). Modo desde el env: dry-run por defecto
    // (NO borra); Junior lo pone a "borrar" tras revisar los logs del dry-run.
    limpiarHuerfanos: (now) =>
      limpiarHuerfanosBunny(
        prisma,
        clienteBunnyReal,
        { libraryId: env.BUNNY_STREAM_LIBRARY_ID, apiKey: env.BUNNY_STREAM_API_KEY },
        {
          now,
          modo: env.RECON_HUERFANOS_MODO,
          perPage: RECON_HUERFANOS_PAGINA,
          graciaMs: RECON_HUERFANOS_GRACIA_MS,
          umbralAbandonoMs: UMBRAL_ABANDONO_MS,
          log: (m) => console.log(m),
        },
      ),
    // Publicados desaparecidos en Bunny (Parte C, integridad de datos — NO destructivo: degrada la
    // fila a FAILED/OBJETO_INEXISTENTE, no borra nada). Modo desde el env: dry-run por defecto.
    reconciliarPublicados: () =>
      reconciliarPublicadosDesaparecidos(
        prisma,
        clienteBunnyReal,
        { libraryId: env.BUNNY_STREAM_LIBRARY_ID, apiKey: env.BUNNY_STREAM_API_KEY },
        {
          modo: env.RECON_PUBLICADOS_MODO,
          lotePorCiclo: RECON_PUBLICADOS_LOTE_POR_CICLO,
          topeFilas: RECON_PUBLICADOS_TOPE_FILAS,
          topePct: RECON_PUBLICADOS_TOPE_PCT,
          log: (m) => console.log(m),
        },
      ),
    // Recalculo del scoreAutoridad de la busqueda (usuarios + retos), cadencia BAJA, cursor rotatorio.
    recalcularScores: (now) =>
      recalcularScoresAutoridad(prisma, {
        now,
        lote: RECALCULO_SCORES_LOTE,
        log: (m) => console.log(m),
      }),
    // Contadores desnormalizados (voteCount / commentCount / likeCount) contra sus tablas fuente.
    // Barrido LOCAL (sin red), cursor rotatorio, idempotente: escribe el recuento, no una diferencia.
    reconciliarContadores: () =>
      reconciliarContadores(prisma, {
        lotePorCiclo: RECON_CONTADORES_LOTE_POR_CICLO,
        log: (m) => console.log(m),
      }),
    // Verificaciones de identidad atascadas (PV2): encola su sincronización (un aviso de Didit perdido
    // en un despliegue no se queda así). Solo escribe Jobs; las llamadas a Didit las hace el job.
    reconciliarVerificaciones: (now) =>
      reconciliarVerificaciones(prisma, { ahora: now, lote: VERIFICACION_RECONCILIACION_LOTE }),
    log: (m) => console.log(m),
  });

  await prisma.$disconnect();
  console.log("[worker] apagado limpio.");
  process.exit(0);
}

main().catch((e) => {
  console.error("[worker] error fatal:", e instanceof Error ? e.message : e);
  process.exit(1);
});
