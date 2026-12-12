/**
 * NOTIFICACIONES — emitir, listar, contar y marcar como leídas.
 *
 * EMITIR ES "INSERTAR SI NO ESTÁ" (INSERT IGNORE sobre el UNIQUE [userId, tipo, refType, refId]). Es la
 * misma disciplina que los puntos: el aviso de un hecho sale UNA vez por muchas veces que se ejecute el
 * código que lo emite. El cierre de reto se re-ejecuta para auto-repararse; el sondeo de vídeos vuelve
 * a pasar; un votante pulsa dos veces. Nada de eso puede repetir un aviso, y no por un `if` que alguien
 * pueda saltarse, sino porque la BD no deja escribir el segundo.
 *
 * Recibe el cliente por parámetro (`Db`: el normal o el de una transacción), como el resto de
 * servicios: los emisores lo llaman DENTRO de la transacción de su hecho cuando la hay (voto,
 * transición de vídeo, puntos), para que el hecho y su aviso existan los dos o ninguno.
 *
 * Sin `server-only` a propósito, como el ledger y los votos: lo usa también el worker.
 */
import { NOTIF_MARCAR_MAX, NOTIF_NO_LEIDAS_TOPE, type TipoNotificacion } from "@/config/constants";
import type { Prisma } from "@/generated/prisma/client";
import { AvisoSchema, type Aviso } from "@/lib/notificaciones";
import type { IdiomaDeTextos } from "@/lib/idioma-ruta";
import { HUECO_SOPORTE } from "@/lib/soporte";
import { componerAviso } from "@/server/avisos-texto";
import type { Db } from "@/server/db/types";
import { rellenadorDeSoporte } from "@/server/soporte";

import { COMENTARIO_VISIBLE } from "./comentario-visible";
import { VIDEO_VISIBLE } from "./video-visible";

/**
 * Emite un aviso a `userId`. Devuelve `true` si lo escribió AHORA y `false` si ya existía (no-op).
 *
 * Valida con Zod ANTES de tocar la BD: un aviso mal formado es un bug del emisor y debe reventar en su
 * test, no acabar como una fila que la bandeja no sabe pintar.
 */
export async function emitirAviso(db: Db, userId: string, aviso: Aviso): Promise<boolean> {
  const a = AvisoSchema.parse(aviso);
  const r = await db.notification.createMany({
    data: [
      {
        userId,
        tipo: a.tipo,
        refType: a.refType,
        refId: a.refId,
        datos: a.datos as Prisma.InputJsonValue,
      },
    ],
    // INSERT IGNORE: si el hecho ya tiene aviso, no se escribe otro. Es LA guarda de idempotencia.
    skipDuplicates: true,
  });
  return r.count === 1;
}

/** Un aviso tal como lo pinta la bandeja. Sin `refId`: podría llevar dentro el id de un votante. */
export interface NotificacionVista {
  id: string;
  tipo: TipoNotificacion;
  texto: string;
  href: string;
  leida: boolean;
  creadaMs: number;
}

export interface PaginaNotificaciones {
  items: NotificacionVista[];
  /** Cursor OPACO de la página siguiente; `null` = no hay más. */
  nextCursor: string | null;
}

/** Tope duro por página: el cliente no elige cuánto se le sirve. */
const LIMITE_MAX = 24;

interface PosicionCursor {
  creadoMs: number;
  id: string;
}

/**
 * El cursor lleva la TUPLA COMPLETA del orden (instante, id), no solo el id: la referencia es un VALOR
 * de orden, no una fila que tenga que seguir existiendo (mismo razonamiento que las participaciones).
 */
function codificarCursor(p: PosicionCursor): string {
  return `${p.creadoMs}.${p.id}`;
}

/** Cursor inválido o manipulado -> primera página. Nunca una excepción por un query param. */
function decodificarCursor(raw: string | null | undefined): PosicionCursor | null {
  if (!raw) return null;
  const m = /^(\d{1,15})\.([A-Za-z0-9_-]{1,64})$/.exec(raw);
  if (!m?.[1] || !m[2]) return null;
  const creadoMs = Number(m[1]);
  if (!Number.isSafeInteger(creadoMs)) return null;
  return { creadoMs, id: m[2] };
}

/**
 * Una página de la bandeja, más recientes primero. KEYSET, jamás OFFSET: con OFFSET, un aviso nuevo que
 * llega mientras se lee desplaza la ventana y la página siguiente repite uno. `(createdAt, id) < (t, i)`
 * con el `id` desempatando, porque dos avisos del mismo cierre nacen en el mismo milisegundo.
 */
export async function listarNotificaciones(
  db: Db,
  userId: string,
  opts: {
    cursor?: string | null;
    limite?: number;
    /**
     * En qué idioma se componen los avisos (P5b4). Lo pone quien pide la página: la de
     * /notificaciones, el de la página; la API de la campana, el de la cookie. Ausente = castellano.
     */
    idioma?: IdiomaDeTextos;
  } = {},
): Promise<PaginaNotificaciones> {
  const limite = Math.min(Math.max(1, Math.floor(opts.limite ?? LIMITE_MAX)), LIMITE_MAX);
  const desde = decodificarCursor(opts.cursor);

  const filas = await db.notification.findMany({
    where: {
      userId,
      ...(desde
        ? {
            OR: [
              { createdAt: { lt: new Date(desde.creadoMs) } },
              { createdAt: new Date(desde.creadoMs), id: { lt: desde.id } },
            ],
          }
        : {}),
    },
    // DESC en las DOS columnas: recorrido hacia atrás de una pasada del índice [userId, createdAt, id].
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limite + 1,
    select: {
      id: true,
      tipo: true,
      refType: true,
      refId: true,
      datos: true,
      leidaEn: true,
      createdAt: true,
    },
  });

  const hayMas = filas.length > limite;
  const pagina = hayMas ? filas.slice(0, limite) : filas;
  // Los ANUNCIOS se pintan con el texto de su `Announcement`, unido por refId: UNA consulta por página.
  const anuncios = await textosDeAnuncios(db, pagina);
  // Y los COMENTARIOS, con el vídeo de su `Comment`, también por refId y también UNA consulta.
  const comentarios = await videosDeComentarios(db, pagina);

  const items: NotificacionVista[] = [];
  for (const f of pagina) {
    // Una fila que no valida (de otra versión, o manipulada) se OMITE: mejor un hueco que un texto roto.
    // Un anuncio cuyo texto ya no existe se OMITE (mejor un hueco que un aviso vacío); una fila que no
    // valida (de otra versión, o con `datos` incompletos) sale con la frase genérica (P5b4).
    const t = componerAviso(f, opts.idioma ?? "es", { anuncios, comentarios });
    if (!t) continue;
    items.push({
      id: f.id,
      tipo: f.tipo as TipoNotificacion,
      texto: t.texto,
      href: t.href,
      leida: f.leidaEn !== null,
      creadaMs: f.createdAt.getTime(),
    });
  }

  // Un aviso que pide escribir (`{soporte}`, PBC) lleva la dirección en TEXTO: la fila entera ya es un
  // enlace (no cabe otro dentro). La configuración solo se lee si alguno la necesita.
  if (items.some((i) => i.texto.includes(HUECO_SOPORTE))) {
    const rellenar = await rellenadorDeSoporte();
    for (const i of items) i.texto = rellenar(i.texto);
  }

  // El cursor sale de la ÚLTIMA FILA LEÍDA, no del último ítem pintado: si se omitió alguna, la página
  // siguiente no puede volver a servirla.
  const ultima = pagina[pagina.length - 1];
  return {
    items,
    nextCursor:
      hayMas && ultima
        ? codificarCursor({ creadoMs: ultima.createdAt.getTime(), id: ultima.id })
        : null,
  };
}

/**
 * Texto de los ANUNCIOS de un lote de avisos, por id del anuncio: UNA consulta para todo el lote. El
 * texto vive en `Announcement` y no se copia en cada aviso; lo usan la bandeja y el inspector del panel.
 */
export async function textosDeAnuncios(
  db: Db,
  filas: ReadonlyArray<{ tipo: string; refType: string; refId: string }>,
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      filas.filter((f) => f.tipo === "ANUNCIO" && f.refType === "ANUNCIO").map((f) => f.refId),
    ),
  ];
  if (ids.length === 0) return new Map();
  const anuncios = await db.announcement.findMany({
    where: { id: { in: ids } },
    select: { id: true, texto: true },
  });
  return new Map(anuncios.map((a) => [a.id, a.texto]));
}

/**
 * A QUÉ VÍDEO pertenece cada COMENTARIO avisado de un lote: UNA consulta para todo el lote, como los
 * textos de los anuncios, nunca una por aviso. Es lo que convierte el aviso en un enlace AL comentario.
 *
 * Solo entran los que siguen viéndose (comentario no retirado y vídeo visible): un aviso cuyo comentario
 * o vídeo ya no está se queda fuera del mapa y su enlace cae al de antes, en vez de llevar a un feed que
 * no puede enseñar nada.
 *
 * Vive aquí y no en el servicio de comentarios a propósito: aquel ya importa `emitirAviso` de este, y la
 * vuelta cerraría un ciclo entre los dos módulos.
 */
export async function videosDeComentarios(
  db: Db,
  filas: ReadonlyArray<{ tipo: string; refType: string; refId: string }>,
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      filas.filter((f) => f.tipo === "COMENTARIO" && f.refType === "COMMENT").map((f) => f.refId),
    ),
  ];
  if (ids.length === 0) return new Map();
  const comentarios = await db.comment.findMany({
    // La CONSTANTE y no `retiradoEn: null` a mano: era la última copia suelta de la condición, y
    // por eso un aviso podía enlazar a un comentario que el umbral ya había escondido — el aviso
    // se pintaba y el enlace llevaba a algo que no se ve. Un comentario que no está visible no
    // tiene enlace, y el aviso cae a su destino de reserva (ver `textoAviso`).
    where: { id: { in: ids }, ...COMENTARIO_VISIBLE, video: VIDEO_VISIBLE },
    select: { id: true, videoId: true },
  });
  return new Map(comentarios.map((c) => [c.id, c.videoId]));
}

/**
 * No-leídas del usuario, CONTADAS (sin contador denormalizado: ver el modelo). Con TOPE: se cuentan como
 * mucho TOPE+1 filas —el LIMIT va dentro del COUNT—, porque pasado el tope el badge dice "99+" y contar
 * las cinco mil restantes no aporta nada. Una sola sentencia: el número es una foto coherente.
 */
export function contarNoLeidas(db: Db, userId: string): Promise<number> {
  return db.notification.count({
    where: { userId, leidaEn: null },
    take: NOTIF_NO_LEIDAS_TOPE + 1,
  });
}

/**
 * Marca como leídas las `ids` que sean del usuario y sigan sin leer. La AUTORIZACIÓN es por
 * CONSTRUCCIÓN: el `userId` va en el WHERE, así que un id ajeno no casa y no se toca (ni se sabe si
 * existe). Idempotente: una ya leída no vuelve a escribirse. Devuelve cuántas cambiaron.
 */
export async function marcarLeidas(
  db: Db,
  userId: string,
  ids: readonly string[],
  ahora: Date = new Date(),
): Promise<number> {
  const unicas = [...new Set(ids)].slice(0, NOTIF_MARCAR_MAX);
  if (unicas.length === 0) return 0;
  const r = await db.notification.updateMany({
    where: { userId, id: { in: unicas }, leidaEn: null },
    data: { leidaEn: ahora },
  });
  return r.count;
}
