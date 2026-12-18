/**
 * PARTICIPACIONES visibles de un reto (Fase 2 · 2d), para el detalle. REGLA DEL MÁS RESTRICTIVO: una
 * participación se ve SOLO si `Submission.status = PUBLISHED` Y `Video.status = PUBLISHED` (si cualquiera
 * de los dos no lo está, no se muestra). Orden por `voteCount` desc y, a igualdad, más nuevas primero
 * (índice [challengeId, voteCount]). Devuelve lo justo para pintar la rejilla y reproducir (el poster lo
 * firma el borde con `bunnyVideoId`; el player usa el `videoId` de BD, que reexige PUBLISHED en servidor).
 *
 * PAGINACIÓN KEYSET, jamás `OFFSET`: con OFFSET, retirar una participación entre dos páginas corre la
 * ventana un puesto y el lector se salta una fila que nunca llegará a ver. Aquí el cursor lleva la
 * TUPLA DE ORDEN COMPLETA (votos, instante de creación, id) y la consulta pide, literalmente, "lo que
 * va estrictamente después de esta tupla". Se piden `limite+1` filas: si viene una de más, hay página
 * siguiente. El índice [challengeId, voteCount] sigue sirviendo (el primer término del WHERE es votos).
 *
 * POR QUÉ NO SE USA EL `cursor` DE PRISMA (como sí hace el feed): comprobado con un test, no de
 * memoria. Prisma resuelve el cursor localizando ESA FILA dentro del conjunto ya filtrado; si la fila
 * del cursor deja de cumplir el `where` —exactamente lo que pasa cuando un admin RETIRA la
 * participación que se acababa de servir— la posición se resuelve mal y la página siguiente se come
 * una participación. Con la tupla explícita eso no puede ocurrir: la referencia es un VALOR de orden,
 * no una fila que tenga que seguir existiendo.
 *
 * El desempate por `id` NO es decorativo: `[voteCount, createdAt]` NO es único (dos participaciones con
 * los mismos votos creadas en el mismo instante —lo normal si dos personas participan a la vez, y
 * seguro en los tests, que insertan con el mismo `now()`— empatan). Sin un tercer criterio ÚNICO el
 * orden no es total, la tupla del cursor es ambigua y la paginación duplica o se salta filas.
 */
import "server-only";

import type { ReportReason } from "@/config/constants";
import { autorParaPanel } from "@/lib/cuenta-eliminada";
import { motivoMasRepetido } from "@/lib/motivo-retirada";
import { retoEstaAbierto } from "@/lib/reto-ventana";
import type { Db } from "@/server/db/types";

import { autoresDestacados } from "./boost-destacados";
import { misLikes } from "./likes";
import { vipsActivosEntre } from "./vip";

/**
 * Lo que TODA participación lleva, la vea el público o el panel. Se separa de `ParticipacionVista`
 * porque los campos de VOTO (`retoId`, `retoAbierto`, `miVoto`) solo tienen sentido en la vista
 * pública: en el panel no se vota, y arrastrarlos ahí obligaría a consultar el voto del ADMIN para
 * nada. Antes `ParticipacionAdmin` heredaba de `ParticipacionVista` a secas y se los habría comido.
 */
export interface ParticipacionBase {
  submissionId: string;
  videoId: string;
  bunnyVideoId: string;
  /** Nombre del fichero de miniatura en Bunny (null = el frame automatico). Va SIEMPRE con el
   *  bunnyVideoId: firmar el poster sin el devuelve la miniatura equivocada. */
  thumbnailFileName: string | null;
  title: string | null;
  votos: number;
  username: string;
  displayName: string | null;
  /** Avatar y puntos del DUENO: el feed del reto pinta su avatar con su anillo de nivel. Columnas
   *  del MISMO select que ya traia su nombre. */
  imagen: string | null;
  puntos: number;
}

/** Participación tal como la ve el PÚBLICO: lo de arriba + lo que el botón de voto necesita. */
export interface ParticipacionVista extends ParticipacionBase {
  /**
   * Reto al que pertenece. Constante en toda la página (es UN reto), pero va en cada ítem a propósito:
   * es la CLAVE del estado de voto en cliente ("un voto por reto") y así el ítem tiene la MISMA forma
   * que el del feed, que es lo que permite que un solo componente pinte los dos.
   */
  retoId: string;
  /** ¿Admite votos AHORA? MISMA regla que aplica el servidor al votar (`lib/reto-ventana`). */
  retoAbierto: boolean;
  /**
   * Participación de este reto donde el usuario ya tiene su voto (`null` = no ha votado, o invitado).
   * Va en el payload para que el botón pinte bien EN LA CARGA y no tras el primer tap.
   */
  miVoto: string | null;
  /** Comentarios visibles de su vídeo (Video.commentCount), para el feed del reto. */
  comentarios: number;
  /** Likes del vídeo, y si los míos están entre ellos. */
  likes: number;
  miLike: boolean;
  /** ¿Es de quien mira? Lo decide el SERVIDOR comparando ids; el cliente no compara nombres. Con él,
   *  el feed sabe qué no ofrecer (denunciar lo propio) sin preguntar por cada vídeo. */
  esMio: boolean;
  /**
   * ¿Su autor tiene una aparición destacada vigente (Boost)? Sale de `autoresDestacados`, el MISMO
   * que usa el feed global: una consulta por página y pertenencia O(1), nunca una por participación.
   * Va en el ítem para que el feed de un reto resalte igual que el global.
   */
  autorDestacado: boolean;
  /**
   * ¿Su autor es VIP ahora mismo? Sale de `vipsActivosEntre`, el MISMO chokepoint que usa el feed
   * global, y con la misma mecánica que `autorDestacado`: una consulta por página y pertenencia
   * O(1), nunca una por participación.
   */
  autorVip: boolean;
  /** CLAVE del color de nombre elegido por el autor (nunca un hex). Solo pinta si `autorVip`. */
  colorNombre: string | null;
}

/** Estado de MI participación en el reto (para el dueño): visible / procesando / fallida / retirada. */
/**
 * `retirada-moderacion` (PQA-2) va aparte de `retirada`: es la única que VETA volver a participar, y la
 * ficha del reto lo dice arriba en vez de ofrecer «Participar» (que el servidor rechazaría). Se lee del
 * motivo explícito, como el veto (`iniciarParticipacion`), nunca del estado del vídeo.
 */
export type EstadoMiParticipacion =
  "publicada" | "procesando" | "fallida" | "retirada" | "retirada-moderacion";

export interface MiParticipacion {
  submissionId: string;
  videoId: string;
  estado: EstadoMiParticipacion;
}

/** Una página de participaciones. `nextCursor = null` significa "no hay más" (fin de la lista). */
export interface PaginaParticipaciones {
  items: ParticipacionVista[];
  /** Cursor OPACO para la SIGUIENTE página. `null` = no hay más. */
  nextCursor: string | null;
}

/** Tamaño de página del detalle: 12 entra justo en la rejilla (1/2/3 columnas) sin dejar hueco feo. */
export const PARTICIPACIONES_LIMITE_DEFECTO = 12;
/** Tope duro por página: el cliente no elige cuánto le servimos (una página no es un volcado). */
export const PARTICIPACIONES_LIMITE_MAX = 24;

/** Posición exacta en el orden: la TUPLA COMPLETA por la que se ordena, no solo el id. */
interface PosicionCursor {
  votos: number;
  creadoMs: number;
  id: string;
}

/**
 * El cursor viaja al cliente, así que se serializa a un texto plano y se REVALIDA al volver. No lleva
 * nada privado: son los mismos votos, el instante de creación y el id que ya se ven en la página.
 */
function codificarCursor(p: PosicionCursor): string {
  return `${p.votos}.${p.creadoMs}.${p.id}`;
}

/** Cursor inválido/manipulado -> `null` = primera página. Nunca una excepción por un query param. */
function decodificarCursor(raw: string | null | undefined): PosicionCursor | null {
  if (!raw) return null;
  const m = /^(-?\d{1,10})\.(\d{1,15})\.([A-Za-z0-9_-]{1,64})$/.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const votos = Number(m[1]);
  const creadoMs = Number(m[2]);
  if (!Number.isSafeInteger(votos) || !Number.isSafeInteger(creadoMs)) return null;
  return { votos, creadoMs, id: m[3] };
}

/**
 * KEYSET explícito: "estrictamente DESPUÉS de esta tupla en el orden [votos ↓, creado ↓, id ↓]". Es la
 * traducción a Prisma de `(voteCount, createdAt, id) < (v, t, i)`. Lo comparten la lista PÚBLICA y la
 * del PANEL: el orden y el cursor son los mismos, solo cambia QUÉ estados entran (el `where` base).
 */
function filtroDespuesDe(desde: PosicionCursor | null) {
  if (!desde) return {};
  return {
    OR: [
      { voteCount: { lt: desde.votos } },
      { voteCount: desde.votos, createdAt: { lt: new Date(desde.creadoMs) } },
      { voteCount: desde.votos, createdAt: new Date(desde.creadoMs), id: { lt: desde.id } },
    ],
  };
}

/** Orden ÚNICO de las participaciones de un reto (público y panel ven el mismo ranking). */
const ORDEN = [{ voteCount: "desc" }, { createdAt: "desc" }, { id: "desc" }] as const;

/**
 * Lista una PÁGINA de participaciones VISIBLES (Submission PUBLISHED + Video PUBLISHED), más votadas
 * primero. La primera página la sirve el Server Component del detalle; las siguientes, el endpoint
 * público `/api/retos/{id}/participaciones?cursor=…`.
 */
export async function listarParticipacionesVisibles(
  db: Db,
  challengeId: string,
  opts: {
    cursor?: string | null;
    limit?: number;
    /** Usuario en sesión, para resolver `miVoto`. Sin él (invitado) NO se consulta nada. */
    userId?: string | null;
    /** "ahora" inyectable, para testear la ventana del reto de forma determinista. */
    ahora?: Date;
  } = {},
): Promise<PaginaParticipaciones> {
  const limite = Math.min(
    Math.max(1, Math.floor(opts.limit ?? PARTICIPACIONES_LIMITE_DEFECTO)),
    PARTICIPACIONES_LIMITE_MAX,
  );
  const despuesDe = filtroDespuesDe(decodificarCursor(opts.cursor));

  // Las tres lecturas van EN PARALELO: ninguna depende de las otras.
  //
  // MI VOTO es UNA sola consulta por página —y por la clave ÚNICA (userId + challengeId), no por
  // `userId` a secas—: aquí solo hay un reto, así que ni hace falta agrupar. Buscar "el último voto
  // del usuario" devolvería el de OTRO reto y contagiaría el estado entre retos.
  const [reto, voto, filas] = await Promise.all([
    db.challenge.findUnique({
      where: { id: challengeId },
      select: { status: true, startsAt: true, deadline: true },
    }),
    opts.userId
      ? db.vote.findUnique({
          where: { userId_challengeId: { userId: opts.userId, challengeId } },
          select: { submissionId: true },
        })
      : Promise.resolve(null),
    db.submission.findMany({
      where: { challengeId, status: "PUBLISHED", video: { status: "PUBLISHED" }, ...despuesDe },
      // El `id` desempata (orden TOTAL): sin él la tupla del cursor es ambigua. Ver cabecera.
      orderBy: [...ORDEN],
      // Una fila de más = "¿hay página siguiente?" sin un COUNT aparte.
      take: limite + 1,
      select: {
        id: true,
        userId: true,
        voteCount: true,
        createdAt: true,
        video: {
          select: {
            id: true,
            bunnyVideoId: true,
            thumbnailFileName: true,
            title: true,
            commentCount: true,
            likeCount: true,
          },
        },
        user: {
          select: {
            username: true,
            displayName: true,
            image: true,
            pointsBalance: true,
            colorNombre: true,
          },
        },
      },
    }),
  ]);

  const abierto = reto ? retoEstaAbierto(reto, opts.ahora ?? new Date()) : false;
  const miVoto = voto?.submissionId ?? null;

  const hayMas = filas.length > limite;
  const visibles = hayMas ? filas.slice(0, limite) : filas;

  // MIS LIKES, LOS AUTORES DESTACADOS y LOS VIP de la pagina: UNA consulta cada uno (nunca una por
  // participacion). Mismo criterio —y los mismos `autoresDestacados` / `vipsActivosEntre`— que el
  // feed global: si cada pantalla resolviera el Boost o el VIP por su cuenta, el mismo autor
  // saldria destacado en una y plano en la otra en cuanto se tocara una de las dos.
  const [mios, destacados, vips] = await Promise.all([
    misLikes(
      db,
      opts.userId,
      visibles.map((f) => f.video.id),
    ),
    autoresDestacados(
      db,
      visibles.map((f) => f.userId),
      opts.ahora ?? new Date(),
    ),
    vipsActivosEntre(
      db,
      visibles.map((f) => f.userId),
      opts.ahora ?? new Date(),
    ),
  ]);

  const items = visibles.map((f) => ({
    submissionId: f.id,
    videoId: f.video.id,
    bunnyVideoId: f.video.bunnyVideoId,
    thumbnailFileName: f.video.thumbnailFileName,
    title: f.video.title,
    votos: f.voteCount,
    username: f.user.username,
    displayName: f.user.displayName,
    imagen: f.user.image,
    puntos: f.user.pointsBalance,
    retoId: challengeId,
    retoAbierto: abierto,
    miVoto,
    comentarios: f.video.commentCount,
    likes: f.video.likeCount,
    miLike: mios.has(f.video.id),
    esMio: opts.userId ? f.userId === opts.userId : false,
    // Pertenencia al conjunto, no una consulta: O(1) por participacion.
    autorDestacado: destacados.has(f.userId),
    autorVip: vips.has(f.userId),
    colorNombre: f.user.colorNombre,
  }));

  const ultima = visibles[visibles.length - 1];
  return {
    items,
    nextCursor:
      hayMas && ultima
        ? codificarCursor({
            votos: ultima.voteCount,
            creadoMs: ultima.createdAt.getTime(),
            id: ultima.id,
          })
        : null,
  };
}

/**
 * MI participación en el reto (la del usuario de la sesión), en CUALQUIER estado, para mostrarle su
 * propio progreso (Procesando/No se pudo procesar) y el botón Reemplazar cuando está publicada. `null`
 * si no participa. El estado se deriva del Video de la Submission (el más restrictivo ya se aplicó al
 * repuntar; aquí basta el estado del vídeo actual de la participación).
 */
export async function miParticipacion(
  db: Db,
  challengeId: string,
  userId: string,
): Promise<MiParticipacion | null> {
  const sub = await db.submission.findUnique({
    where: { challengeId_userId: { challengeId, userId } },
    select: { id: true, retiradaMotivo: true, video: { select: { id: true, status: true } } },
  });
  if (!sub) return null;
  const estado: EstadoMiParticipacion =
    sub.retiradaMotivo === "MODERACION"
      ? "retirada-moderacion"
      : sub.video.status === "PUBLISHED"
        ? "publicada"
        : sub.video.status === "PENDING"
          ? "procesando"
          : sub.video.status === "FAILED"
            ? "fallida"
            : "retirada"; // REMOVED / REJECTED
  return { submissionId: sub.id, videoId: sub.video.id, estado };
}

/**
 * Estado de una participación tal y como lo lee el ADMIN en el panel. Es la MISMA derivación que ve el
 * dueño en su detalle, pero nombrada desde la moderación. Copy humano, nunca PENDING/FAILED/REMOVED.
 */
export type EstadoParticipacionAdmin =
  | "visible"
  | "procesando"
  | "no-publicada"
  /** Retirada por MODERACIÓN: hay un veto que levantar (y, con el reto abierto, algo que restaurar). */
  | "retirada-moderacion"
  /** Retirada por su AUTOR (o al borrar su cuenta con el reto abierto): no hay nada que deshacer. */
  | "retirada-autor";

export interface ParticipacionAdmin extends ParticipacionBase {
  estado: EstadoParticipacionAdmin;
  creadaEn: Date;
  /** Solo un vídeo PUBLISHED es reproducible (lo reexige el endpoint firmado); el resto, no. */
  reproducible: boolean;
  /**
   * ¿Hay un veto de MODERACIÓN que el admin pueda levantar? Es lo que distingue "la retiré yo" de "el
   * dueño borró su vídeo": solo la primera bloquea al usuario, y solo la primera tiene algo que deshacer.
   * Es `estado === "retirada-moderacion"`, con nombre propio para quien lo lee.
   */
  bloqueadaPorModeracion: boolean;
  /** La cuenta del autor se borró (PQA-2): `username` llega vacío y la vista dice «Cuenta eliminada». */
  cuentaEliminada: boolean;
  /**
   * El motivo más repetido entre las denuncias ABIERTAS de su vídeo: con él nace el desplegable de
   * «Retirar» (PQA-2). Solo sugiere; elige quien modera. `null` sin denuncias.
   */
  motivoSugerido: ReportReason | null;
}

export interface PaginaParticipacionesAdmin {
  items: ParticipacionAdmin[];
  nextCursor: string | null;
}

/**
 * EL ESTADO DE UNA PARTICIPACIÓN PARA EL PANEL — UNA regla para la tabla y para las estadísticas del
 * reto (PQA-2). Antes eran dos: la tabla derivaba el estado de los dos `status` y las tarjetas contaban
 * con sus propios `where`, y se contradecían: «Retiradas · Por moderación» contaba también las que
 * retiró su autor, y la de una cuenta borrada en un reto cerrado salía a la vez «Visible» (cuenta en el
 * resultado) y «Retirada» (su vídeo está REMOVED). Ahora cada participación cae en UN estado y las
 * tarjetas suman la tabla.
 *
 *  - el MOTIVO manda sobre todo: `retiradaMotivo` es la fuente única de quién retiró (moderación o
 *    autor), como en la regla de volver a participar;
 *  - VISIBLE es exactamente `PARTICIPACION_QUE_CUENTA` (la del top, el cierre y el ranking): publicada
 *    y con su vídeo publicado, o de una cuenta borrada en un reto ya cerrado (conserva su puesto);
 *  - lo demás, por el vídeo: en curso, o no llegó a publicarse.
 */
export function clasificarParticipacion(f: {
  status: string;
  retiradaMotivo: string | null;
  videoStatus: string;
  autorBorrado: boolean;
}): EstadoParticipacionAdmin {
  if (f.retiradaMotivo === "MODERACION") return "retirada-moderacion";
  if (f.status === "REMOVED") return "retirada-autor";
  if (f.status === "PUBLISHED" && (f.videoStatus === "PUBLISHED" || f.autorBorrado)) {
    return "visible";
  }
  if (f.videoStatus === "PENDING" || (f.videoStatus === "PUBLISHED" && f.status === "PENDING")) {
    return "procesando";
  }
  return "no-publicada"; // FAILED / REJECTED, o un vídeo REMOVED fuera de los casos de arriba
}

/**
 * Lista una PÁGINA de participaciones de un reto PARA EL PANEL: TODAS, en cualquier estado (visibles,
 * en proceso, no publicadas y retiradas). Es la diferencia con la lista pública, que solo devuelve las
 * visibles — moderar exige ver también lo que el público NO ve, y comprobar que una retirada sigue
 * retirada.
 *
 * MISMO orden y MISMO cursor que la pública (se comparten `ORDEN` y `filtroDespuesDe`): el admin ve el
 * ranking en el mismo orden que la gente, con las ocultas intercaladas donde les toca.
 *
 * El GUARD de rol NO vive aquí: lo pone el endpoint (`requireRole("ADMIN")`), como el resto de
 * servicios. Este módulo solo consulta.
 */
export async function listarParticipacionesAdmin(
  db: Db,
  challengeId: string,
  opts: { cursor?: string | null; limit?: number } = {},
): Promise<PaginaParticipacionesAdmin> {
  const limite = Math.min(
    Math.max(1, Math.floor(opts.limit ?? PARTICIPACIONES_LIMITE_DEFECTO)),
    PARTICIPACIONES_LIMITE_MAX,
  );
  const despuesDe = filtroDespuesDe(decodificarCursor(opts.cursor));

  const filas = await db.submission.findMany({
    where: { challengeId, ...despuesDe },
    orderBy: [...ORDEN],
    take: limite + 1,
    select: {
      id: true,
      status: true,
      retiradaMotivo: true,
      voteCount: true,
      createdAt: true,
      video: {
        select: {
          id: true,
          bunnyVideoId: true,
          thumbnailFileName: true,
          title: true,
          status: true,
        },
      },
      user: {
        select: {
          username: true,
          displayName: true,
          image: true,
          pointsBalance: true,
          deletedAt: true,
        },
      },
    },
  });

  const hayMas = filas.length > limite;
  const visibles = hayMas ? filas.slice(0, limite) : filas;

  // La sugerencia del motivo: las denuncias abiertas de los vídeos de la página, en UNA consulta.
  const porMotivo =
    visibles.length === 0
      ? []
      : await db.report.groupBy({
          by: ["targetId", "reason"],
          where: {
            status: "OPEN",
            targetType: "VIDEO",
            targetId: { in: visibles.map((f) => f.video.id) },
          },
          _count: { _all: true },
        });

  const items: ParticipacionAdmin[] = visibles.map((f) => {
    const autor = autorParaPanel(f.user);
    const estado = clasificarParticipacion({
      status: f.status,
      retiradaMotivo: f.retiradaMotivo,
      videoStatus: f.video.status,
      autorBorrado: autor.cuentaEliminada,
    });
    return {
      submissionId: f.id,
      videoId: f.video.id,
      bunnyVideoId: f.video.bunnyVideoId,
      thumbnailFileName: f.video.thumbnailFileName,
      title: f.video.title,
      votos: f.voteCount,
      username: autor.username,
      displayName: autor.displayName,
      imagen: autor.cuentaEliminada ? null : f.user.image,
      puntos: f.user.pointsBalance,
      estado,
      creadaEn: f.createdAt,
      reproducible: f.video.status === "PUBLISHED",
      bloqueadaPorModeracion: estado === "retirada-moderacion",
      cuentaEliminada: autor.cuentaEliminada,
      motivoSugerido: motivoMasRepetido(
        porMotivo
          .filter((g) => g.targetId === f.video.id)
          .map((g) => ({ motivo: g.reason, n: g._count._all })),
      ),
    };
  });

  const ultima = visibles[visibles.length - 1];
  return {
    items,
    nextCursor:
      hayMas && ultima
        ? codificarCursor({
            votos: ultima.voteCount,
            creadoMs: ultima.createdAt.getTime(),
            id: ultima.id,
          })
        : null,
  };
}
