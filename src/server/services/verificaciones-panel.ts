/**
 * LAS VERIFICACIONES DE IDENTIDAD EN EL PANEL (PV3b) — solo lectura y solo para el admin.
 *
 * ┌─ LA CIFRA Y LA LISTA LEEN EL MISMO FILTRO ─────────────────────────────────────────────────────┐
 * │ Los dos contadores de «pendiente» (`pendientesPanel`) y las dos pestañas de la lista salen de    │
 * │ `filtroVerificaciones`: el número junto a «Verificaciones» y las filas que se ven al pulsarlo no │
 * │ pueden decir cosas distintas. Por eso las INCIDENCIAS se cuentan como UNA consulta con las tres   │
 * │ condiciones en un `OR` (atascadas, sin borrar en Didit, menores): una fila que cumple dos se      │
 * │ cuenta una vez, igual que sale una vez en la lista.                                                │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ SIN PII ──────────────────────────────────────────────────────────────────────────────────────┐
 * │ `SELECT_LISTA` es lo ÚNICO que sale de la base de datos para pintar la lista: ni el nombre        │
 * │ verificado (ni cifrado ni descifrado), ni el correo, ni nada de Didit más allá del session_id,    │
 * │ que es lo que hace falta para buscarla en su consola. Lo fija `tests/verificaciones-panel`.       │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * KEYSET sobre `(creadaEn, id)`, nunca OFFSET. Sin índice propio a propósito: la tabla crece con una
 * fila por intento (tope de 5 por persona) y las pestañas que se miran a diario («En revisión»,
 * «Incidencias») entran por el índice `[estado, purgadaEn, sincronizadaEn]`.
 */
import "server-only";

import {
  VERIFICACION_PANEL_ATASCADA_MARGEN_MS,
  VERIFICACION_PANEL_MENORES_DIAS,
  VERIFICACION_PANEL_PAGINA,
  VERIFICACION_PANEL_SIN_BORRAR_MS,
  VERIFICACION_SESION_EXPIRA_S,
  type EntornoDidit,
  type EstadoVerificacion,
} from "@/config/constants";
import type { Prisma } from "@/generated/prisma/client";
import { codificarCursorTiempo, decodificarCursorTiempo } from "@/lib/cursor-tiempo";
import { filasQueCuentan } from "@/lib/verificacion-intentos";
import type { Db } from "@/server/db/types";

export type FiltroVerificacionesPanel = "REVISION" | "INCIDENCIAS" | "TODAS";
export const FILTROS_VERIFICACIONES_PANEL: readonly FiltroVerificacionesPanel[] = [
  "REVISION",
  "INCIDENCIAS",
  "TODAS",
];

const SIN_DECISION: EstadoVerificacion[] = ["CREADA", "EN_CURSO"];
/** Los estados finales que el barrido intenta borrar en Didit (los mismos que él usa). */
const FINALES: EstadoVerificacion[] = ["APROBADA", "RECHAZADA", "CADUCADA", "ABANDONADA"];
const DIA_MS = 24 * 60 * 60 * 1000;

/** Los tres cortes de las incidencias, en un instante. */
export function cortesIncidencias(ahora: Date) {
  const t = ahora.getTime();
  return {
    atascadaAntesDe: new Date(
      t - (VERIFICACION_SESION_EXPIRA_S * 1000 + VERIFICACION_PANEL_ATASCADA_MARGEN_MS),
    ),
    sinBorrarAntesDe: new Date(t - VERIFICACION_PANEL_SIN_BORRAR_MS),
    menorDesde: new Date(t - VERIFICACION_PANEL_MENORES_DIAS * DIA_MS),
  };
}

/** EL filtro de cada pestaña, y de cada contador. */
export function filtroVerificaciones(
  filtro: FiltroVerificacionesPanel,
  ahora: Date,
): Prisma.VerificacionIdentidadWhereInput {
  if (filtro === "REVISION") {
    return { estado: { in: ["EN_REVISION", "REENVIADA"] }, purgadaEn: null };
  }
  if (filtro === "INCIDENCIAS") {
    const c = cortesIncidencias(ahora);
    return {
      OR: [
        // a) atascada: sin decisión y más vieja que la caducidad + margen.
        { estado: { in: SIN_DECISION }, purgadaEn: null, creadaEn: { lt: c.atascadaAntesDe } },
        // b) en un estado final desde hace más del margen, y sin borrar en Didit.
        { estado: { in: FINALES }, purgadaEn: null, estadoEn: { lt: c.sinBorrarAntesDe } },
        // c) la aprobación de una cuenta marcada como menor hace poco. Es UNA fila por cuenta: una
        //    vez marcada, no puede abrir otra sesión (`verificacion.ts`, rechazo MENOR).
        { estado: "APROBADA", user: { identidadMenorEn: { gte: c.menorDesde } } },
        // d) PDC: la aprobación de una cuenta bloqueada hace poco porque su documento ya estaba en
        //    otra cuenta viva (con la misma ventana que los menores).
        { estado: "APROBADA", user: { identidadDuplicadaEn: { gte: c.menorDesde } } },
      ],
    };
  }
  return {};
}

export async function contarVerificaciones(
  db: Db,
  filtro: FiltroVerificacionesPanel,
  ahora: Date = new Date(),
): Promise<number> {
  return db.verificacionIdentidad.count({ where: filtroVerificaciones(filtro, ahora) });
}

/** Lo ÚNICO que se lee para la lista. Ver «SIN PII» arriba. */
export const SELECT_LISTA = {
  id: true,
  diditSessionId: true,
  entorno: true,
  estado: true,
  creadaEn: true,
  decididaEn: true,
  purgadaEn: true,
  sincronizadaEn: true,
  user: { select: { id: true, username: true, deletedAt: true, identidadMenorEn: true } },
} as const satisfies Prisma.VerificacionIdentidadSelect;

export interface VerificacionEnPanel {
  id: string;
  diditSessionId: string;
  entorno: EntornoDidit | string;
  estado: EstadoVerificacion | string;
  creadaEn: Date;
  decididaEn: Date | null;
  purgadaEn: Date | null;
  sincronizadaEn: Date | null;
  /** `null` si la cuenta está borrada: no hay ficha a la que enlazar ni alias que enseñar. */
  persona: { id: string; alias: string } | null;
  /** La cuenta está marcada como menor (la fila es su aprobación). */
  menor: boolean;
  /**
   * PDC: el documento de esta aprobación ya lo tiene OTRA cuenta viva (y por eso esta no quedó
   * habilitada). Con enlace a aquella ficha.
   */
  documentoEnOtraCuenta: { id: string; alias: string } | null;
  /** PDC, solo informativo: el mismo documento estuvo en una cuenta que ya está borrada. */
  documentoEnCuentaBorrada: boolean;
  /**
   * PQA-2 (hallazgo 27): ¿esta sesión le gasta un intento a la persona? Con la MISMA regla que su
   * pantalla (`filasQueCuentan`, sobre TODAS sus filas): una «En curso» que Didit reutilizará no cuenta,
   * y el panel lo dice en vez de dejar que «En curso» y «Te quedan 3 intentos» parezcan contradecirse.
   */
  cuentaComoIntento: boolean;
}

/**
 * Qué filas de la página cuentan como intento (PQA-2). UNA consulta por página: el estado y la fecha
 * de TODAS las filas de las personas que salen (la regla depende de las demás), nada más.
 */
async function filasQueCuentanDe(db: Db, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const todas = await db.verificacionIdentidad.findMany({
    where: { userId: { in: [...new Set(userIds)] } },
    select: { id: true, userId: true, estado: true, creadaEn: true },
  });
  const porPersona = new Map<string, typeof todas>();
  for (const f of todas) porPersona.set(f.userId, [...(porPersona.get(f.userId) ?? []), f]);
  const cuentan = new Set<string>();
  for (const filas of porPersona.values()) {
    for (const f of filasQueCuentan(filas)) cuentan.add(f.id);
  }
  return cuentan;
}

/**
 * LO QUE DICE LA HUELLA DEL DOCUMENTO DE CADA FILA (PDC). Dos consultas por página, sean cuantas sean
 * las filas: las huellas que trajeron estas verificaciones, y quién más tiene cada una. Nunca el
 * documento: solo cuentas.
 */
async function marcasDeDocumento(
  db: Db,
  filas: readonly { id: string; userId: string }[],
): Promise<
  Map<string, Pick<VerificacionEnPanel, "documentoEnOtraCuenta" | "documentoEnCuentaBorrada">>
> {
  const marcas = new Map<
    string,
    Pick<VerificacionEnPanel, "documentoEnOtraCuenta" | "documentoEnCuentaBorrada">
  >();
  if (filas.length === 0) return marcas;
  const propias = await db.documentoHuella.findMany({
    where: { verificacionId: { in: filas.map((f) => f.id) } },
    select: { huella: true, userId: true, verificacionId: true },
  });
  if (propias.length === 0) return marcas;
  const otras = await db.documentoHuella.findMany({
    where: { huella: { in: [...new Set(propias.map((p) => p.huella))] } },
    select: {
      huella: true,
      userId: true,
      huellaViva: true,
      user: { select: { username: true, deletedAt: true } },
    },
  });
  for (const p of propias) {
    if (!p.verificacionId) continue;
    const ajenas = otras.filter((o) => o.huella === p.huella && o.userId !== p.userId);
    // La dueña es la OTRA fila con `huellaViva`. La que ganó no se marca sola: el UNIQUE deja una
    // única fila viva por huella, y es la suya.
    const duena = ajenas.find((o) => o.huellaViva !== null && o.user.deletedAt === null);
    marcas.set(p.verificacionId, {
      documentoEnOtraCuenta: duena ? { id: duena.userId, alias: duena.user.username } : null,
      documentoEnCuentaBorrada: ajenas.some((o) => o.user.deletedAt !== null),
    });
  }
  return marcas;
}

export async function listarVerificaciones(
  db: Db,
  opciones: { filtro: FiltroVerificacionesPanel; cursor?: string | null; ahora?: Date },
): Promise<{ items: VerificacionEnPanel[]; proximoCursor: string | null }> {
  const ahora = opciones.ahora ?? new Date();
  const desde = decodificarCursorTiempo(opciones.cursor);
  const filtro = filtroVerificaciones(opciones.filtro, ahora);
  // En un `AND`: el filtro de incidencias ya trae su `OR` en la raíz, y fundirlo con spread se lo
  // comería (ver `lib/cursor-tiempo`).
  const where: Prisma.VerificacionIdentidadWhereInput = desde
    ? {
        AND: [
          filtro,
          {
            OR: [
              { creadaEn: { lt: new Date(desde.creadoMs) } },
              { creadaEn: new Date(desde.creadoMs), id: { lt: desde.id } },
            ],
          },
        ],
      }
    : filtro;
  const filas = await db.verificacionIdentidad.findMany({
    where,
    orderBy: [{ creadaEn: "desc" }, { id: "desc" }],
    take: VERIFICACION_PANEL_PAGINA + 1,
    select: SELECT_LISTA,
  });
  const hayMas = filas.length > VERIFICACION_PANEL_PAGINA;
  const pagina = hayMas ? filas.slice(0, VERIFICACION_PANEL_PAGINA) : filas;
  const ultima = pagina.at(-1);
  const [documento, cuentan] = await Promise.all([
    marcasDeDocumento(
      db,
      pagina.filter((f) => f.estado === "APROBADA").map((f) => ({ id: f.id, userId: f.user.id })),
    ),
    filasQueCuentanDe(
      db,
      pagina.map((f) => f.user.id),
    ),
  ]);
  return {
    items: pagina.map((f) => ({
      id: f.id,
      diditSessionId: f.diditSessionId,
      entorno: f.entorno,
      estado: f.estado,
      creadaEn: f.creadaEn,
      decididaEn: f.decididaEn,
      purgadaEn: f.purgadaEn,
      sincronizadaEn: f.sincronizadaEn,
      persona: f.user.deletedAt ? null : { id: f.user.id, alias: f.user.username },
      menor: f.estado === "APROBADA" && f.user.identidadMenorEn !== null,
      documentoEnOtraCuenta: documento.get(f.id)?.documentoEnOtraCuenta ?? null,
      documentoEnCuentaBorrada: documento.get(f.id)?.documentoEnCuentaBorrada ?? false,
      cuentaComoIntento: cuentan.has(f.id),
    })),
    proximoCursor:
      hayMas && ultima
        ? codificarCursorTiempo({ creadoMs: ultima.creadaEn.getTime(), id: ultima.id })
        : null,
  };
}

/**
 * Las aprobadas y rechazadas de una ventana (el «ayer» del resumen diario): por la fecha en que la fila
 * LLEGÓ a ese estado. Las aprobaciones de una cuenta menor, o con el documento en otra cuenta viva (PDC),
 * no cuentan como aprobadas: no habilitan, y ya salen en las incidencias.
 */
export async function decididasEnVentana(
  db: Db,
  ventana: { gte: Date; lt: Date },
): Promise<{ aprobadas: number; rechazadas: number }> {
  const [aprobadas, rechazadas] = await Promise.all([
    db.verificacionIdentidad.count({
      where: {
        estado: "APROBADA",
        estadoEn: ventana,
        user: { identidadMenorEn: null, identidadDuplicadaEn: null },
      },
    }),
    db.verificacionIdentidad.count({ where: { estado: "RECHAZADA", estadoEn: ventana } }),
  ]);
  return { aprobadas, rechazadas };
}
