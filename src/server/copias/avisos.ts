/**
 * LOS AVISOS DE LAS COPIAS (PBK). Dos, y los dos salen por la COLA (`SEND_EMAIL`, el de siempre) con su
 * `idempotencyKey`, al `ADMIN_EMAIL`:
 *
 *  1. EL FALLO EN EL ACTO: la copia o la prueba fallan → el proceso de copias encola el correo con lo que
 *     pasó (`avisarFalloCopia`). Un correo por ejecución fallida.
 *
 *  2. EL HOMBRE MUERTO: una vez al día el WORKER mira el DESTINO (Bunny Storage) —no un log, no una fila
 *     que escriba el proceso de copias— y avisa si la última copia tiene más de 26 h o la última prueba
 *     buena más de 8 días (`revisarCopias`). Mirar el destino es lo que detecta TAMBIÉN que el proceso de
 *     copias dejó de correr: uno que no corre no escribe nada, y «nada» se leería como «todo bien».
 *     Un correo por INCIDENTE (histéresis en `SystemState`, la de `avisarConHisteresis`): avisa al cruzar,
 *     calla mientras siga igual y se re-arma cuando vuelve a estar bien.
 *
 * Por qué la cola y no el SMTP directo de los avisos técnicos del worker (ver `ADMIN_EMAIL` en env.ts):
 * el directo existe para avisar de que la COLA está rota, y esto no va de la cola. La cola reintenta un
 * SMTP caído con su backoff en minutos; el directo, en este aviso diario, no reintentaría hasta el día
 * siguiente.
 */
import "server-only";

import { CLAVE_AVISO_COPIAS, CLAVE_ESTADO_COPIAS } from "@/config/constants";
import { MARCA } from "@/config/marca";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Db } from "@/server/db/types";
import {
  copiasOrdenadas,
  DIR_COPIAS,
  DIR_PRUEBAS,
  estadoCopias,
  ultimaPruebaOk,
  type EstadoCopias,
} from "@/lib/copias";
import type { EmailAdapter } from "@/server/email/adapter";
import { correoAlEquipo } from "@/server/email/correo";
import { enqueueEmail } from "@/server/email/send";
import { avisarConHisteresis } from "@/server/jobs/aviso-histeresis";
import { escribirEstado, leerEstado } from "@/server/services/system-state";

import { listarArbol, type AlmacenCopias } from "./almacen";
import { ErrorCopia } from "./errores";

const HORA_MS = 60 * 60 * 1000;

/**
 * Si el destino no responde, el aviso espera a que lleve TANTO sin poder mirarlo: un fallo suelto de red
 * a las 6 no es un incidente (la revisión se repite cada hora mientras falle).
 */
export const COPIAS_SIN_MIRAR_MAX_H = 6;

function sello(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** El correo de un fallo de copia o de prueba, encolado. Sin destinatario, lo dice en el log y no encola. */
export async function avisarFalloCopia(
  db: Db,
  entrada: {
    adminEmail?: string;
    que: "copia" | "prueba";
    error: unknown;
    ahora: Date;
    log: (m: string) => void;
  },
): Promise<void> {
  const tipo = entrada.error instanceof ErrorCopia ? entrada.error.tipo : "DESCONOCIDO";
  const detalle =
    entrada.error instanceof ErrorCopia
      ? entrada.error.message
      : "fallo inesperado (ver el log de copias)";
  if (!entrada.adminEmail) {
    entrada.log(
      `[copias] *** FALLO (${tipo}) y sin ADMIN_EMAIL: nadie recibe el aviso. ${detalle}`,
    );
    return;
  }
  const que =
    entrada.que === "copia" ? "la copia de la base de datos" : "la prueba de restauración";
  await enqueueEmail(
    db,
    correoAlEquipo({
      to: entrada.adminEmail,
      subject: `${MARCA}: ha fallado ${que} (${tipo})`,
      text:
        `Ha fallado ${que} del ${entrada.ahora.toISOString()} (UTC).\n\n${detalle}\n\n` +
        "Qué hacer: mira el registro con\n" +
        "  docker compose -f docker-compose.prod.yml logs --tail=200 copias\n" +
        "y la sección «Copias de seguridad» del README. Para repetirla a mano, ahí está el comando.",
    }),
    { idempotencyKey: `copias:fallo:${entrada.que}:${sello(entrada.ahora)}` },
  );
}

/** Lo que guarda la revisión para `/api/health`. */
interface EstadoGuardado {
  ultimaCopia: string | null;
  ultimaPruebaOk: string | null;
  /** La última vez que se PUDO mirar el destino. */
  mirado: string | null;
}

function leerGuardado(v: string | null): EstadoGuardado | null {
  if (!v) return null;
  try {
    const x = JSON.parse(v) as Partial<EstadoGuardado>;
    // Sin la marca de revisión no es un estado guardado por `revisarCopias`: no se inventa uno.
    if (typeof x.mirado !== "string") return null;
    return {
      ultimaCopia: typeof x.ultimaCopia === "string" ? x.ultimaCopia : null,
      ultimaPruebaOk: typeof x.ultimaPruebaOk === "string" ? x.ultimaPruebaOk : null,
      mirado: typeof x.mirado === "string" ? x.mirado : null,
    };
  } catch {
    return null;
  }
}

/** Un adaptador de correo que ENCOLA (`SEND_EMAIL`) en vez de enviar: para reutilizar la histéresis. */
function adaptadorCola(db: PrismaClient, clave: string): EmailAdapter {
  return {
    name: "cola",
    send: (m) => enqueueEmail(db, correoAlEquipo(m), { idempotencyKey: clave }),
  };
}

/**
 * LA REVISIÓN DIARIA DEL WORKER. Mira el destino, guarda lo visto para el health y avisa (una vez por
 * incidente) si hace falta. Si el destino no responde: lanza (el worker la repite en una hora) salvo
 * que lleve `COPIAS_SIN_MIRAR_MAX_H` sin poder mirarlo, y entonces eso es el incidente.
 */
export async function revisarCopias(
  db: PrismaClient,
  entrada: {
    almacen: AlmacenCopias;
    ahora: Date;
    adminEmail?: string;
    log: (m: string) => void;
  },
): Promise<{ estado: EstadoCopias; avisado: boolean }> {
  const { ahora } = entrada;
  const anterior = leerGuardado(await leerEstado(db, CLAVE_ESTADO_COPIAS));
  let estado: EstadoCopias;
  try {
    const copias = (await listarArbol(entrada.almacen, DIR_COPIAS)).map((o) => o.nombre);
    const pruebas = (await entrada.almacen.listar(DIR_PRUEBAS)).map((o) => o.nombre);
    const ultimaCopia = copiasOrdenadas(copias)[0]?.fecha ?? null;
    const pruebaOk = ultimaPruebaOk(pruebas);
    estado = estadoCopias({ ultimaCopia, ultimaPruebaOk: pruebaOk }, ahora);
    await escribirEstado(
      db,
      CLAVE_ESTADO_COPIAS,
      JSON.stringify({
        ultimaCopia: ultimaCopia?.toISOString() ?? null,
        ultimaPruebaOk: pruebaOk?.toISOString() ?? null,
        mirado: ahora.toISOString(),
      } satisfies EstadoGuardado),
    );
  } catch (err) {
    const mirado = anterior?.mirado ? new Date(anterior.mirado) : null;
    const sinMirarH = mirado ? (ahora.getTime() - mirado.getTime()) / HORA_MS : Infinity;
    if (sinMirarH < COPIAS_SIN_MIRAR_MAX_H) throw err;
    estado = {
      ultimaHaceH: null,
      pruebaOk: false,
      superado: true,
      motivos: [
        `No se puede mirar el destino de las copias (Bunny Storage) desde ` +
          (mirado ? `hace ${Math.floor(sinMirarH)} h` : "que se configuró") +
          `: ${err instanceof Error ? err.message : "?"}. Sin poder mirarlo, no se sabe si hay copias.`,
      ],
    };
  }

  const avisado = await avisarConHisteresis(db, {
    clave: CLAVE_AVISO_COPIAS,
    superado: estado.superado,
    mensaje: () => ({
      to: "",
      subject: `${MARCA}: las copias de la base de datos necesitan atención`,
      text:
        `${estado.motivos.join("\n")}\n\n` +
        "Las copias van a Bunny Storage cada día a las 03:15 UTC y se prueban los domingos a las 04:15 UTC " +
        "(servicio `copias` del compose de producción). Mira su registro con\n" +
        "  docker compose -f docker-compose.prod.yml logs --tail=200 copias\n" +
        "y la sección «Copias de seguridad» del README.\n\n" +
        "Este aviso no se repite mientras siga igual; vuelve a salir si se arregla y se estropea otra vez.",
    }),
    sinDestinatario:
      "[worker] AVISO copias: hay un problema con las copias, pero no hay ADMIN_EMAIL.",
    enviado: "[worker] AVISO copias encolado para el admin.",
    adapter: adaptadorCola(db, `copias:aviso:${sello(ahora)}`),
    adminEmail: entrada.adminEmail,
    log: entrada.log,
  });
  return { estado, avisado };
}

/**
 * Para `/api/health`: horas desde la última copia y si la última prueba buena está en plazo, según lo que
 * vio la última revisión. `null` si aún no hay ninguna revisión. Solo números y un booleano.
 */
export async function leerEstadoCopias(
  db: PrismaClient,
  ahora: Date,
): Promise<{ ultimaHaceH: number | null; pruebaOk: boolean } | null> {
  const g = leerGuardado(await leerEstado(db, CLAVE_ESTADO_COPIAS));
  if (!g) return null;
  const e = estadoCopias(
    {
      ultimaCopia: g.ultimaCopia ? new Date(g.ultimaCopia) : null,
      ultimaPruebaOk: g.ultimaPruebaOk ? new Date(g.ultimaPruebaOk) : null,
    },
    ahora,
  );
  return { ultimaHaceH: e.ultimaHaceH, pruebaOk: e.pruebaOk };
}
