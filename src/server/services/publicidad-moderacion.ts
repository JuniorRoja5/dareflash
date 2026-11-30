/**
 * LA MODERACIÓN POSTERIOR DE LA PUBLICIDAD, DEL LADO DEL ADMIN (Fase 9 · P8): el listado del panel, el
 * contador del menú, la ficha, RETIRAR con motivo y ABSOLVER.
 *
 * ┌─ SE MONTA SOBRE LA MÁQUINA QUE YA EXISTE (§6.4 del plan) ──────────────────────────────────────┐
 * │ Denunciar, el umbral y la inmunidad son los de los vídeos (`denuncias.ts`, `ocultado-automatico`):│
 * │ aquí no se reinventa nada de eso. Lo propio de la publicidad es lo que le pasa a una campaña al  │
 * │ decidir —liberar plazas, avisar a una empresa, dejar de servirse al momento— y que la decide el  │
 * │ ADMIN, no la cola de moderación de vídeos: retirar una campaña es una decisión comercial.        │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ «AL MOMENTO» QUIERE DECIR DESPUÉS DE CONFIRMAR ───────────────────────────────────────────────┐
 * │ La caché de campañas servibles (`campanasDeHoy`) se vacía DESPUÉS del commit: dentro de la       │
 * │ transacción, otra petición podría rellenarla con lo de antes y servir la campaña retirada 60 s   │
 * │ más. Y es una caché POR PROCESO: con un solo `web` basta vaciarla aquí; con varias instancias,   │
 * │ habría que avisar a todas (ver el docblock de la caché).                                         │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LO INTERNO NO SALE: la nota de la retirada y quién la firmó se quedan en el panel y en el AuditLog. A
 * la empresa le llega el MOTIVO de la lista cerrada, en el portal y por correo, y nada más.
 */
import "server-only";

import { correoEn, idiomaDelDestinatario, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";

import {
  type AlcancePublicidad,
  ETIQUETA_MOTIVO_RETIRADA_PUBLICIDAD,
  type EstadoPublicidad,
  type EstadoVisiblePublicidad,
  type MotivoRetiradaPublicidad,
  PUBLICIDAD_PANEL_PAGINA,
  type ReportReason,
} from "@/config/constants";
import { MotivoRetiradaPublicidadSchema } from "@/config/esquemas";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import {
  codificarCursorTiempo,
  conKeysetTiempo,
  decodificarCursorTiempo,
} from "@/lib/cursor-tiempo";
import { diaDe, estadoVisiblePublicidad, sumarDias } from "@/lib/publicidad";
import type { Db } from "@/server/db/types";

import { levantarAutoOcultoEnTx, sellarDescarteEnTx } from "./ocultado-automatico";
import {
  type ReanudacionTrasAbsolver,
  calendarios,
  nombresDeEstados,
  reanudarTrasAbsolverEnTx,
  zonaLegible,
} from "./publicidad";
import { bloquearEmpresa, conReintentos } from "./publicidad-cerrojos";
import { devolverDiaEnTx } from "./publicidad-consumo";
import { formatearDiaClave, type Idioma } from "@/lib/formato";

// ---------------------------------------------------------------------------------------------------
// El listado y el contador
// ---------------------------------------------------------------------------------------------------

/**
 * LOS FILTROS DEL LISTADO. «En revisión» es lo que espera una decisión (la pausó el umbral); «con
 * denuncias», lo que tiene alguna abierta sin haber llegado al umbral.
 */
export const FILTROS_PUBLICIDAD_PANEL = [
  "REVISION",
  "DENUNCIADAS",
  "ACTIVAS",
  "RETIRADAS",
  "TODAS",
] as const;
export type FiltroPublicidadPanel = (typeof FILTROS_PUBLICIDAD_PANEL)[number];

/** El filtro EN REVISIÓN, en un solo sitio: lo usan la lista y el contador del menú. */
const EN_REVISION = {
  estado: "PAUSADA",
  ocultoAutoEn: { not: null },
} satisfies Prisma.PublicidadWhereInput;

/**
 * CUÁNTAS ESPERAN DECISIÓN: el número de la insignia del menú. Sale del MISMO filtro que la lista
 * «En revisión», así que el número y las filas no pueden decir cosas distintas. Va sobre el índice de
 * `ocultoAutoEn`: el panel lo pide en cada página.
 */
export function contarPublicidadEnRevision(db: Db): Promise<number> {
  return db.publicidad.count({ where: EN_REVISION });
}

/** Ids de las campañas con alguna denuncia ABIERTA (pocas: no crece con el inventario). */
async function idsConDenunciasAbiertas(db: Db): Promise<string[]> {
  const filas = await db.report.findMany({
    where: { targetType: "PUBLICIDAD", status: "OPEN" },
    distinct: ["targetId"],
    select: { targetId: true },
  });
  return filas.map((f) => f.targetId);
}

async function filtroDe(
  db: Db,
  filtro: FiltroPublicidadPanel,
): Promise<Prisma.PublicidadWhereInput> {
  switch (filtro) {
    case "REVISION":
      return EN_REVISION;
    case "DENUNCIADAS":
      // Con alguna denuncia abierta (las que están en revisión también la tienen: salen en los dos).
      return { id: { in: await idsConDenunciasAbiertas(db) } };
    case "ACTIVAS":
      return { estado: "ACTIVA" };
    case "RETIRADAS":
      return { estado: "RETIRADA" };
    case "TODAS":
      return { estado: { not: "BORRADOR" } };
  }
}

/** Una fila del listado del panel. El admin SÍ ve de qué empresa es (es su trabajo). */
export interface PublicidadEnPanel {
  id: string;
  nombre: string;
  empresa: { id: string; nombre: string };
  estado: EstadoVisiblePublicidad;
  alcance: AlcancePublicidad;
  zona: string;
  denunciasAbiertas: number;
  creadaMs: number;
}

const SELECT_PANEL = {
  id: true,
  nombre: true,
  estado: true,
  alcance: true,
  estadoCodigo: true,
  ocultoAutoEn: true,
  createdAt: true,
  empresa: { select: { id: true, nombre: true } },
  ciudad: { select: { nombre: true, estadoNombre: true } },
  paises: { select: { paisIso: true } },
} as const;

async function denunciasPorCampana(db: Db, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const filas = await db.report.groupBy({
    by: ["targetId"],
    where: { targetType: "PUBLICIDAD", status: "OPEN", targetId: { in: [...ids] } },
    _count: { _all: true },
  });
  return new Map(filas.map((f) => [f.targetId, f._count._all]));
}

/** EL LISTADO DEL PANEL, por KEYSET sobre (createdAt, id), con el filtro compuesto con AND. */
export async function listarPublicidadPanel(
  db: Db,
  opciones: { filtro?: FiltroPublicidadPanel; cursor?: string | null; ahora?: Date } = {},
): Promise<{ items: PublicidadEnPanel[]; nextCursor: string | null }> {
  const ahora = opciones.ahora ?? new Date();
  const filtro = await filtroDe(db, opciones.filtro ?? "REVISION");
  const filas = await db.publicidad.findMany({
    where: conKeysetTiempo(filtro, decodificarCursorTiempo(opciones.cursor)),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PUBLICIDAD_PANEL_PAGINA + 1,
    select: SELECT_PANEL,
  });
  const hayMas = filas.length > PUBLICIDAD_PANEL_PAGINA;
  const pagina = hayMas ? filas.slice(0, PUBLICIDAD_PANEL_PAGINA) : filas;
  const ids = pagina.map((f) => f.id);
  const [cals, estados, denuncias] = await Promise.all([
    calendarios(db, ids, ahora),
    nombresDeEstados(
      db,
      pagina.flatMap((f) => (f.estadoCodigo ? [f.estadoCodigo] : [])),
    ),
    denunciasPorCampana(db, ids),
  ]);
  const ultima = pagina.at(-1);
  return {
    items: pagina.map((f) => {
      const cal = cals.get(f.id);
      return {
        id: f.id,
        nombre: f.nombre,
        empresa: f.empresa,
        estado: estadoVisiblePublicidad(
          f.estado as EstadoPublicidad,
          { ocupaHoy: cal?.ocupaHoy ?? false, ocupaDespues: cal?.ocupaDespues ?? false },
          f.ocultoAutoEn !== null,
        ),
        alcance: f.alcance as AlcancePublicidad,
        zona: zonaLegible(f, estados),
        denunciasAbiertas: denuncias.get(f.id) ?? 0,
        creadaMs: f.createdAt.getTime(),
      };
    }),
    nextCursor:
      hayMas && ultima
        ? codificarCursorTiempo({ creadoMs: ultima.createdAt.getTime(), id: ultima.id })
        : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// La ficha
// ---------------------------------------------------------------------------------------------------

export interface FichaPublicidadPanel extends PublicidadEnPanel {
  texto: string;
  destinoUrl: string;
  imagen: string | null;
  /** Las denuncias abiertas, contadas por motivo (sin quién: el panel no abre la lista de denunciantes). */
  motivos: { motivo: ReportReason; cuantas: number }[];
  retirada: {
    motivo: string;
    /** La nota interna: SOLO para el panel. */
    nota: string | null;
    en: number;
  } | null;
}

export async function fichaPublicidadPanel(
  db: Db,
  publicidadId: string,
  ahora: Date = new Date(),
): Promise<FichaPublicidadPanel | null> {
  const f = await db.publicidad.findUnique({
    where: { id: publicidadId },
    select: {
      ...SELECT_PANEL,
      texto: true,
      destinoUrl: true,
      imagen: true,
      retiradaMotivo: true,
      retiradaNota: true,
      retiradaEn: true,
    },
  });
  if (!f) return null;
  const [cals, estados, porMotivo] = await Promise.all([
    calendarios(db, [f.id], ahora),
    nombresDeEstados(db, f.estadoCodigo ? [f.estadoCodigo] : []),
    db.report.groupBy({
      by: ["reason"],
      where: { targetType: "PUBLICIDAD", targetId: f.id, status: "OPEN" },
      _count: { _all: true },
    }),
  ]);
  const cal = cals.get(f.id);
  const motivo = MotivoRetiradaPublicidadSchema.safeParse(f.retiradaMotivo);
  return {
    id: f.id,
    nombre: f.nombre,
    empresa: f.empresa,
    estado: estadoVisiblePublicidad(
      f.estado as EstadoPublicidad,
      { ocupaHoy: cal?.ocupaHoy ?? false, ocupaDespues: cal?.ocupaDespues ?? false },
      f.ocultoAutoEn !== null,
    ),
    alcance: f.alcance as AlcancePublicidad,
    zona: zonaLegible(f, estados),
    denunciasAbiertas: porMotivo.reduce((s, m) => s + m._count._all, 0),
    creadaMs: f.createdAt.getTime(),
    texto: f.texto,
    destinoUrl: f.destinoUrl,
    imagen: f.imagen,
    motivos: porMotivo
      .map((m) => ({ motivo: m.reason as ReportReason, cuantas: m._count._all }))
      .sort((a, b) => b.cuantas - a.cuantas),
    retirada:
      f.estado === "RETIRADA" && motivo.success && f.retiradaEn
        ? {
            motivo: ETIQUETA_MOTIVO_RETIRADA_PUBLICIDAD[motivo.data],
            nota: f.retiradaNota,
            en: f.retiradaEn.getTime(),
          }
        : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Retirar y absolver
// ---------------------------------------------------------------------------------------------------

export const ACCION_RETIRAR_PUBLICIDAD = "PUBLICIDAD_RETIRADA";
export const ACCION_ABSOLVER_PUBLICIDAD = "PUBLICIDAD_ABSUELTA";

export type ResultadoDecisionPublicidad =
  /** Al absolver, qué pasó al reanudarla (`null` si no estaba en revisión: no había nada que reanudar). */
  | { estado: "hecho"; reanudacion?: ReanudacionTrasAbsolver["tipo"] | null }
  | { estado: "sin_cambios" }
  | { estado: "rechazado"; motivo: "NO_EXISTE" | "NO_SE_PUEDE" };

/** Cierra las denuncias ABIERTAS de una campaña. Devuelve cuántas. */
async function cerrarDenunciasPublicidad(
  tx: Db,
  publicidadId: string,
  estado: "RESOLVED" | "DISMISSED",
): Promise<number> {
  const r = await tx.report.updateMany({
    where: { targetType: "PUBLICIDAD", targetId: publicidadId, status: "OPEN" },
    data: { status: estado },
  });
  return r.count;
}

/** El correo y el nombre de la empresa dueña, para avisarla. */
async function duenaDe(tx: Db, publicidadId: string) {
  return tx.publicidad.findUnique({
    where: { id: publicidadId },
    select: {
      nombre: true,
      // El idioma GUARDADO de la dueña (P7), en la MISMA consulta que ya traía su correo.
      empresa: { select: { nombre: true, user: { select: { email: true, idioma: true } } } },
    },
  });
}

async function vaciarCache(): Promise<void> {
  const { olvidarCacheDeHoy } = await import("./publicidad-entrega");
  olvidarCacheDeHoy();
}

/**
 * RETIRA UNA CAMPAÑA (solo ADMIN). Pasa a RETIRADA con su motivo —de la lista cerrada— y una nota
 * interna opcional; libera sus días DESDE HOY (si no, una campaña retirada seguiría bloqueando una de
 * las plazas de su zona); cierra sus denuncias como RESOLVED; deja traza en AuditLog; y le escribe a la
 * empresa con el MOTIVO (la nota no). Todo en la misma transacción. Y deja de servirse AL MOMENTO: la
 * caché se vacía al confirmar.
 *
 * DINERO (P9): el día de la retirada NO SE COBRA —si ya se había cobrado al empezar el día, se le
 * devuelve—. Los días anteriores, que sí se mostraron, no se devuelven (acordado en P8); los de después
 * no se llegan a cobrar.
 *
 * ORDEN DE CERROJOS, el único de la publicidad (`publicidad-cerrojos.ts`): Empresa → sus denuncias →
 * la campaña → la ocupación → el ledger. Hasta P9 iba campaña → ocupación → denuncias, al revés que
 * `denunciar`: una retirada y una denuncia de la misma campaña a la vez se esperaban la una a la otra.
 * Las denuncias se BLOQUEAN antes de mirar la campaña (sin cambiarlas: si la retirada no procede, no
 * se toca nada), y se cierran después.
 *
 * Se puede retirar lo que se sirve o podría volver a servirse: activa, programada, pausada o en
 * revisión. Un borrador no ha salido nunca, y una terminada o retirada ya no saldrá.
 */
export async function retirarPublicidad(
  db: PrismaClient,
  entrada: {
    publicidadId: string;
    adminId: string;
    motivo: MotivoRetiradaPublicidad;
    nota?: string | null;
    appUrl: string;
    ahora?: Date;
  },
): Promise<ResultadoDecisionPublicidad> {
  const ahora = entrada.ahora ?? new Date();
  const hoy = diaDe(ahora);
  const fila = await db.publicidad.findUnique({
    where: { id: entrada.publicidadId },
    select: { empresaId: true },
  });
  if (!fila) return { estado: "rechazado", motivo: "NO_EXISTE" };

  const r = await conReintentos(() =>
    db.$transaction(async (tx): Promise<ResultadoDecisionPublicidad> => {
      await bloquearEmpresa(tx, fila.empresaId);
      await tx.$queryRaw`
        SELECT \`id\` FROM \`Report\`
        WHERE \`targetType\` = 'PUBLICIDAD' AND \`targetId\` = ${entrada.publicidadId} FOR UPDATE`;
      const filas = await tx.$queryRaw<{ estado: string }[]>`
        SELECT \`estado\` FROM \`Publicidad\` WHERE \`id\` = ${entrada.publicidadId} FOR UPDATE`;
      const estado = filas[0]?.estado;
      if (!estado) return { estado: "rechazado", motivo: "NO_EXISTE" };
      if (estado === "RETIRADA") return { estado: "sin_cambios" };
      if (estado !== "ACTIVA" && estado !== "PAUSADA") {
        return { estado: "rechazado", motivo: "NO_SE_PUEDE" };
      }
      // Ya no está «en revisión»: está decidida. El auto-oculto se levanta por SU puerta, la única
      // (`levantarAutoOcultoEnTx`), igual que hace la retirada de un vídeo; nunca con un `null` a mano.
      await levantarAutoOcultoEnTx(tx, {
        targetType: "PUBLICIDAD",
        targetId: entrada.publicidadId,
      });
      await tx.publicidad.update({
        where: { id: entrada.publicidadId },
        data: {
          estado: "RETIRADA",
          retiradaMotivo: entrada.motivo,
          retiradaNota: entrada.nota?.trim() || null,
          retiradaPor: entrada.adminId,
          retiradaEn: ahora,
        },
      });
      await tx.zonaOcupacion.deleteMany({
        where: { publicidadId: entrada.publicidadId, dia: { gte: hoy } },
      });
      const devuelto = await devolverDiaEnTx(tx, {
        empresaId: fila.empresaId,
        publicidadId: entrada.publicidadId,
        dia: hoy,
      });
      const cerradas = await cerrarDenunciasPublicidad(tx, entrada.publicidadId, "RESOLVED");
      await tx.auditLog.create({
        data: {
          actorId: entrada.adminId,
          action: ACCION_RETIRAR_PUBLICIDAD,
          targetType: "PUBLICIDAD",
          targetId: entrada.publicidadId,
          metadata: { motivo: entrada.motivo, denunciasCerradas: cerradas, diaDevuelto: devuelto },
        },
      });
      await avisarEmpresaEnTx(tx, entrada.publicidadId, entrada.appUrl, ahora, {
        clave: `publicidad-retirada:${entrada.publicidadId}`,
        aviso: correoDeRetirada(entrada.motivo, devuelto),
      });
      return { estado: "hecho" };
    }),
  );
  if (r.estado === "hecho") await vaciarCache();
  return r;
}

/**
 * ABSUELVE UNA CAMPAÑA DENUNCIADA (solo ADMIN): sus denuncias abiertas pasan a DISMISSED y se SELLA la
 * absolución —durante la inmunidad, el umbral no la vuelve a ocultar (el candado de siempre)—.
 *
 * Si el umbral la había pausado, SE REANUDA SOLA en esta misma transacción (revisión de P8: absolver es
 * decir que no hizo nada malo, y no se le hace entrar a reanudarla después de perder días por unas
 * denuncias injustas), con el MISMO cuerpo que el botón de la empresa: los días que le faltan desde hoy,
 * su tarifa congelada y lo comprometido. Si no cabe —la zona se llenó mientras la revisábamos, o no le
 * llega el saldo— queda pausada, y el correo dice cuál de los casos ha pasado (y, si es la zona, la
 * primera fecha libre). El crédito no se mueve en ningún caso: reanudar no cobra (cobra cada día, P9).
 *
 * ORDEN DE CERROJOS: Empresa → denuncias → campaña → ocupación. La Empresa primero, como en todo lo que
 * compromete saldo, y como PRIMERA sentencia: la instantánea se toma después de esperarla, y lo
 * comprometido se lee con lo que la otra transacción acaba de confirmar. Por eso su id se lee ANTES,
 * fuera (una campaña no cambia de empresa). Las denuncias antes que la campaña porque `denunciar` va en
 * ese sentido (crea la denuncia y luego pausa): al revés, una absolución y una denuncia a la vez se
 * esperarían la una a la otra.
 */
export async function absolverPublicidad(
  db: PrismaClient,
  entrada: { publicidadId: string; adminId: string; appUrl: string; ahora?: Date },
): Promise<ResultadoDecisionPublicidad> {
  const ahora = entrada.ahora ?? new Date();
  const fila = await db.publicidad.findUnique({
    where: { id: entrada.publicidadId },
    select: { empresaId: true },
  });
  if (!fila) return { estado: "rechazado", motivo: "NO_EXISTE" };

  const r = await conReintentos(() =>
    db.$transaction(async (tx): Promise<ResultadoDecisionPublicidad> => {
      await bloquearEmpresa(tx, fila.empresaId);
      const objeto = { targetType: "PUBLICIDAD" as const, targetId: entrada.publicidadId };
      const cerradas = await cerrarDenunciasPublicidad(tx, entrada.publicidadId, "DISMISSED");
      const levantado = await levantarAutoOcultoEnTx(tx, objeto);
      // Como en los vídeos: el juicio se sella solo si de verdad había algo que juzgar (si no, sería
      // regalar inmunidad por pulsar un botón).
      if (cerradas > 0) await sellarDescarteEnTx(tx, objeto, ahora);
      if (!levantado && cerradas === 0) return { estado: "sin_cambios" };
      // Solo la que pausó el UMBRAL se reanuda: el umbral solo pausa campañas ACTIVAS, así que es
      // devolverla a lo que la empresa tenía en marcha. Una que nunca llegó a pausarse sigue como estaba.
      const reanudacion = levantado
        ? await reanudarTrasAbsolverEnTx(tx, fila.empresaId, entrada.publicidadId, ahora)
        : null;
      await tx.auditLog.create({
        data: {
          actorId: entrada.adminId,
          action: ACCION_ABSOLVER_PUBLICIDAD,
          targetType: "PUBLICIDAD",
          targetId: entrada.publicidadId,
          metadata: {
            denunciasDescartadas: cerradas,
            levantada: levantado,
            reanudacion: reanudacion?.tipo ?? null,
          },
        },
      });
      if (reanudacion) {
        await avisarEmpresaEnTx(tx, entrada.publicidadId, entrada.appUrl, ahora, {
          clave: `publicidad-absuelta:${entrada.publicidadId}:${ahora.getTime()}`,
          aviso: correoDeAbsolucion(reanudacion, diaDe(ahora)),
        });
      }
      return { estado: "hecho", reanudacion: reanudacion?.tipo ?? null };
    }),
  );
  // Vuelve a servirse en la SIGUIENTE petición, no al caducar la caché (vaciarla dentro de la
  // transacción la rellenaría con lo de antes).
  if (r.estado === "hecho" && r.reanudacion) await vaciarCache();
  return r;
}

/**
 * LO QUE SE LE CUENTA A LA EMPRESA de su campaña, ya en SU idioma (P7). Es una función del idioma
 * porque quien decide qué contar (retirar, absolver, el cobro) aún no sabe a quién escribe: el idioma
 * sale de la fila de la dueña, que se carga al avisar (`avisarEmpresaEnTx`).
 */
export type AvisoCampana = (idioma: Idioma) => {
  titulo: string;
  cuerpo: (nombre: string) => string;
  nota: string;
};

/** EL CORREO DE LA RETIRADA: el motivo de la lista cerrada, en el idioma del portal de la empresa. */
export function correoDeRetirada(
  motivo: MotivoRetiradaPublicidad,
  devuelto: boolean,
): AvisoCampana {
  return (idioma) => {
    const t = textosCorreo(idioma, "correos");
    const tp = textosCorreo(idioma, "publicidad");
    return {
      titulo: t("campana_tituloRetirada"),
      cuerpo: (nombre) =>
        `${t("campana_retirada", { nombre })} ${tp(`motivoRetirada_${motivo}`)}${
          devuelto ? ` ${t("campana_devuelto")}` : ""
        }`,
      nota: t("campana_notaRetirada"),
    };
  };
}

/**
 * EL CORREO DE LA ABSOLUCIÓN dice cuál de los casos ha pasado: que vuelve a mostrarse, o por qué sigue
 * pausada y qué puede hacer. Lo que se revisó está en orden en todos; lo que cambia es el final.
 */
export function correoDeAbsolucion(r: ReanudacionTrasAbsolver, hoy: Date): AvisoCampana {
  return (idioma) => {
    const t = textosCorreo(idioma, "correos");
    // Un día de campaña es una CLAVE de día UTC: etiqueta de calendario, sin zona (Fase 11).
    const dia = (d: Date) => formatearDiaClave(d, idioma, "diaMesLargo");
    const enOrden = (nombre: string) => t("campana_enOrden", { nombre });
    const gratis = t("campana_gratis");
    const enOrdenTitulo = t("campana_tituloEnOrden");
    switch (r.tipo) {
      case "REANUDADA": {
        const dias = t("campana_diasQueQuedan", { n: r.dias });
        const hasta = dia(sumarDias(r.inicio, r.dias - 1));
        return {
          titulo: t("campana_tituloVuelve"),
          cuerpo: (nombre) =>
            `${enOrden(nombre)} ${
              r.inicio.getTime() === hoy.getTime()
                ? t("campana_vuelveHoy", { dias, hasta })
                : t("campana_vuelveEl", { inicio: dia(r.inicio), dias, hasta })
            }`,
          nota: gratis,
        };
      }
      case "SIN_DIAS":
        return {
          titulo: enOrdenTitulo,
          cuerpo: (nombre) => `${enOrden(nombre)} ${t("campana_sinDias")}`,
          nota: gratis,
        };
      case "ZONA_LLENA":
        return {
          titulo: enOrdenTitulo,
          cuerpo: (nombre) =>
            `${enOrden(nombre)} ${
              r.primeraLibre
                ? t("campana_zonaLlenaFecha", { fecha: dia(r.primeraLibre) })
                : t("campana_zonaLlena")
            }`,
          nota: gratis,
        };
      case "SIN_SALDO":
        return {
          titulo: enOrdenTitulo,
          cuerpo: (nombre) => `${enOrden(nombre)} ${t("campana_sinSaldo")}`,
          nota: gratis,
        };
      case "EMPRESA_NO_OPERA":
        return {
          titulo: enOrdenTitulo,
          cuerpo: (nombre) => `${enOrden(nombre)} ${t("campana_noOpera")}`,
          nota: t("campana_notaDudas"),
        };
    }
  };
}

/** El correo a la empresa (un hecho, un correo, con su clave). Sin correo de la cuenta, no se encola. */
export async function avisarEmpresaEnTx(
  tx: Db,
  publicidadId: string,
  appUrl: string,
  ahora: Date,
  m: { clave: string; aviso: AvisoCampana },
): Promise<void> {
  const d = await duenaDe(tx, publicidadId);
  const email = d?.empresa.user.email;
  if (!email) return;
  const idioma = idiomaDelDestinatario(d.empresa.user.idioma);
  const { enqueueEmail } = await import("@/server/email/send");
  await enqueueEmail(
    tx,
    correoPublicidadEmpresa(idioma, { email, nombre: d.nombre, publicidadId, appUrl }, m.aviso),
    {
      idempotencyKey: m.clave,
      runAt: ahora,
    },
  );
}

/** EL CORREO A LA EMPRESA sobre su campaña, en SU idioma. Puro. */
export function correoPublicidadEmpresa(
  idioma: Idioma,
  destino: { email: string; nombre: string; publicidadId: string; appUrl: string },
  aviso: AvisoCampana,
): CorreoListo {
  const t = textosCorreo(idioma, "correos");
  const m = aviso(idioma);
  const enlace = enlaceCorreo(
    destino.appUrl,
    idioma,
    `/empresa/publicidad/${destino.publicidadId}`,
  );
  const cuerpo = m.cuerpo(destino.nombre);
  return correoEn(idioma, {
    to: destino.email,
    subject: m.titulo,
    text: [cuerpo, "", t("campana_texto", { enlace }), "", m.nota].join("\n"),
    html: renderCorreoHtml(
      {
        preheader: cuerpo,
        titulo: m.titulo,
        intro: cuerpo,
        cta: { texto: t("campana_cta"), href: enlace },
        notas: [m.nota],
      },
      idioma,
    ),
  });
}

/** Para el formulario del panel: los motivos, en el orden en que se ofrecen. */
export const MOTIVOS_RETIRADA_PUBLICIDAD = MotivoRetiradaPublicidadSchema.options.map((clave) => ({
  clave,
  etiqueta: ETIQUETA_MOTIVO_RETIRADA_PUBLICIDAD[clave],
}));
