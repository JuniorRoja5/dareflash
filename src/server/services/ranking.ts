/**
 * RANKING (Fase 4, capa de datos). Dos rankings distintos, y no se parecen:
 *
 *  - MENSUAL: por VICTORIAS del mes natural (UTC), no por puntos del mes. Un usuario con 3 victorias
 *    va por delante de uno con 1, aunque el segundo tenga más puntos acumulados de otras cosas. La
 *    verdad son las filas de `ChallengeResult`; `RankingMensual` es su caché.
 *  - DEL RETO: las participaciones por votos, con EXACTAMENTE la misma regla de orden que usó el
 *    cierre para repartir. Se reutiliza `ordenarParaCierre`; reescribirla aquí garantizaría que un
 *    día el podio que se enseña y el que cobró dejen de coincidir.
 *
 * KEYSET SIEMPRE, nunca OFFSET. Con OFFSET, la página 50 obliga a la base a producir y descartar las
 * 49 anteriores, y si algo cambia entre página y página los elementos se repiten o se saltan. Lo que
 * hace posible el keyset es que el orden sea TOTAL: aquí lo cierra `userId`, que es único.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { ordenarParaCierre, type ParticipacionCierre } from "@/lib/cierre-reto";
import { periodoDe, rangoDelPeriodo } from "@/lib/periodo";

import { USUARIO_VISIBLE } from "./usuario-visible";
import { vipsActivosEntre } from "./vip";

/** El `now` se inyecta en todo para poder probar los bordes de mes sin esperar al día 1. */
export function periodoActual(now: Date = new Date()): string {
  return periodoDe(now);
}

/**
 * Recuenta y guarda las victorias del periodo para los usuarios indicados.
 *
 * Se llama DENTRO de la transacción que crea los `ChallengeResult`, con el mismo cliente: así el
 * caché y el hecho se escriben juntos o no se escribe ninguno. Y se escribe el VALOR ABSOLUTO
 * recontado, nunca `increment`: un cierre que se re-ejecuta inserta 0 resultados nuevos
 * (`skipDuplicates`) y aquí recuenta el mismo número, así que converge. Con `increment` sumaría otra
 * vez — el mismo motivo por el que el ledger escribe el saldo calculado y no un incremento.
 */
export async function recontarVictoriasDelPeriodo(
  /** Cliente de transacción (o el cliente normal): así el caché se escribe con el hecho. */
  tx: Prisma.TransactionClient,
  userIds: readonly string[],
  periodo: string,
): Promise<void> {
  const { desde, hasta } = rangoDelPeriodo(periodo);
  for (const userId of new Set(userIds)) {
    const victorias = await tx.challengeResult.count({
      // Cubierto por @@index([userId, createdAt]) de ChallengeResult.
      where: { userId, createdAt: { gte: desde, lt: hasta } },
    });
    await tx.rankingMensual.upsert({
      where: { periodo_userId: { periodo, userId } },
      create: { periodo, userId, victorias },
      update: { victorias },
    });
  }
}

/**
 * Recuenta y guarda las VICTORIAS DE POR VIDA de los usuarios indicados (`User.victoriasTotales`).
 *
 * Es el gemelo de `recontarVictoriasDelPeriodo` y por las mismas razones: el listado del panel ordena
 * por victorias, eso es un COUNT, y un agregado no se pagina por keyset. Misma disciplina, palabra por
 * palabra: se llama DENTRO de la transacción que crea los `ChallengeResult`, con el mismo cliente, y
 * escribe el VALOR ABSOLUTO recontado. Con `increment`, un cierre re-ejecutado —que inserta 0
 * resultados nuevos por `skipDuplicates`— sumaría otra vez.
 *
 * `updateMany` y no `update` a propósito: un ganador cuya cuenta ya no existe afecta a 0 filas en vez
 * de tumbar la transacción del cierre entero. El resultado sigue escrito; el caché de un usuario que
 * no está no le importa a nadie.
 */
export async function recontarVictoriasTotales(
  tx: Prisma.TransactionClient,
  userIds: readonly string[],
): Promise<void> {
  for (const userId of new Set(userIds)) {
    // Cubierto por @@index([userId, createdAt]) de ChallengeResult (el prefijo basta).
    const victorias = await tx.challengeResult.count({ where: { userId } });
    await tx.user.updateMany({ where: { id: userId }, data: { victoriasTotales: victorias } });
  }
}

export interface FilaRankingMensual {
  userId: string;
  username: string;
  displayName: string | null;
  image: string | null;
  victorias: number;
  /** Puntos totales, para derivar el nivel. NO se guarda ningún nivel: se calcula al pintar. */
  puntos: number;
  /** ¿VIP ahora mismo? UNA consulta para toda la página (`vipsActivosEntre`), nunca una por fila. */
  esVip: boolean;
  /** CLAVE del color de nombre (nunca un hex). Solo pinta si `esVip`. */
  colorNombre: string | null;
}

export interface PaginaRanking {
  filas: FilaRankingMensual[];
  /** Cursor opaco para la página siguiente, o `null` si no hay más. */
  cursor: string | null;
}

/** Cursor del keyset: la última posición servida. Opaco para quien lo recibe. */
function serializarCursor(victorias: number, userId: string): string {
  return `${victorias}:${userId}`;
}

function leerCursor(cursor: string): { victorias: number; userId: string } | null {
  const corte = cursor.indexOf(":");
  if (corte <= 0) return null;
  const victorias = Number(cursor.slice(0, corte));
  const userId = cursor.slice(corte + 1);
  if (!Number.isInteger(victorias) || userId.length === 0) return null;
  return { victorias, userId };
}

/**
 * Ranking mensual, paginado por KEYSET.
 *
 * ORDEN TOTAL: `victorias DESC, userId DESC`. El segundo criterio no es cosmético — sin él, dos
 * usuarios con las mismas victorias no tienen un orden definido, y la página siguiente puede repetir
 * a uno y saltarse al otro. Que las DOS columnas vayan en la misma dirección tampoco es casual: así
 * la consulta es un recorrido hacia atrás del índice `[periodo, victorias, userId]` de una sola
 * pasada; con direcciones mezcladas InnoDB tendría que ordenar en memoria.
 *
 * Empatar a victorias y desempatar por id es arbitrario, sí. Cualquier desempate lo es cuando el dato
 * de verdad —las victorias— es idéntico; lo que no se puede es NO tener ninguno.
 *
 * Sin victorias en el mes, la lista sale VACÍA. No se rellena con nadie: un ranking con gente que no
 * ha ganado nada es un dato falso.
 */
export async function rankingMensual(
  db: PrismaClient,
  opciones: { periodo?: string; limite?: number; cursor?: string | null; now?: Date } = {},
): Promise<PaginaRanking> {
  const periodo = opciones.periodo ?? periodoActual(opciones.now);
  const limite = Math.min(Math.max(opciones.limite ?? 20, 1), 100);
  const desde = opciones.cursor ? leerCursor(opciones.cursor) : null;

  const filas = await db.rankingMensual.findMany({
    where: {
      periodo,
      // Nadie con 0 victorias entra en un ranking de victorias: estaría ocupando sitio sin haber
      // ganado nada. Puede haber filas a 0 si una victoria se revierte.
      victorias: { gt: 0 },
      ...(desde
        ? {
            OR: [
              { victorias: { lt: desde.victorias } },
              { victorias: desde.victorias, userId: { lt: desde.userId } },
            ],
          }
        : {}),
    },
    orderBy: [{ victorias: "desc" }, { userId: "desc" }],
    // Se pide UNA de más para saber si hay página siguiente sin un COUNT aparte.
    take: limite + 1,
    select: { userId: true, victorias: true },
  });

  const visibles = filas.slice(0, limite);
  const hayMas = filas.length > limite;

  // Los datos de presentación se traen en UNA consulta para los ids de la página (no una por fila).
  // Y la marca VIP, igual: otra consulta para TODA la página, del mismo conjunto de ids.
  const ids = visibles.map((f) => f.userId);
  const [usuarios, vips] = await Promise.all([
    // Solo personas VISIBLES (`USUARIO_VISIBLE`). Una fila de la caché cuyo dueño no lo es —borrado,
    // baneado o cuenta de empresa— se cae abajo (el `flatMap`), igual que una que no tuviera usuario:
    // antes salía con su nombre y su enlace llevaba a un perfil que respondía 404.
    db.user.findMany({
      where: { id: { in: ids }, ...USUARIO_VISIBLE },
      select: {
        id: true,
        username: true,
        displayName: true,
        image: true,
        pointsBalance: true,
        colorNombre: true,
      },
    }),
    vipsActivosEntre(db, ids, opciones.now),
  ]);
  const porId = new Map(usuarios.map((u) => [u.id, u]));

  const ultima = visibles[visibles.length - 1];
  return {
    filas: visibles.flatMap((f) => {
      const u = porId.get(f.userId);
      // Un usuario borrado deja su fila de ranking huérfana (no hay FK, como en los ledgers): se
      // omite en vez de pintar un hueco con nombre vacío.
      return u
        ? [
            {
              userId: f.userId,
              username: u.username,
              displayName: u.displayName,
              image: u.image,
              victorias: f.victorias,
              puntos: u.pointsBalance,
              // Pertenencia al conjunto, no una consulta: O(1) por fila.
              esVip: vips.has(f.userId),
              colorNombre: u.colorNombre,
            },
          ]
        : [];
    }),
    cursor: hayMas && ultima ? serializarCursor(ultima.victorias, ultima.userId) : null,
  };
}

export interface FilaTopReto {
  submissionId: string;
  userId: string;
  username: string;
  displayName: string | null;
  image: string | null;
  votos: number;
  puesto: number;
  /** ¿VIP ahora mismo? UNA consulta para todo el top, nunca una por fila. */
  esVip: boolean;
  /** CLAVE del color de nombre (nunca un hex). Solo pinta si `esVip`. */
  colorNombre: string | null;
  /**
   * La cuenta se borró (PBC): conserva su puesto y sus votos, pero sin nada de la persona —ni nombre,
   * ni foto, ni marca VIP—. La vista pinta «Cuenta eliminada» en su lugar, sin enlace.
   */
  cuentaEliminada: boolean;
}

/**
 * Una participación que CUENTA en el top de un reto: publicada de verdad, vídeo incluido (la regla del
 * más restrictivo, la misma que usa el cierre). Nombrada UNA vez porque la usan varias consultas —el
 * top, la elección del reto que /ranking enseña y las métricas del panel— y tienen que decir lo mismo:
 * si divergieran, /ranking podría ofrecer un reto cuyo top sale vacío, o el panel sumar votos de algo
 * que el público ya no ve.
 */
export const PARTICIPACION_QUE_CUENTA = {
  status: "PUBLISHED",
  OR: [
    { video: { is: { status: "PUBLISHED" } } },
    // LA DE UNA CUENTA BORRADA (PBC): su vídeo se borra de Bunny y queda REMOVED, pero en un reto
    // CERRADO la participación sigue PUBLISHED —es su resultado— y conserva su puesto como «Cuenta
    // eliminada». En un reto abierto el borrado la retira (REMOVED), así que esta rama no la cuela.
    // Una retirada por su dueño o por moderación tampoco: las dos ponen la participación en REMOVED.
    { user: { is: { deletedAt: { not: null } } } },
  ],
} as const satisfies Prisma.SubmissionWhereInput;

/**
 * El reto cuyo top enseña /ranking: el ÚLTIMO CERRADO que tenga AL MENOS UNA participación que cuente.
 * Un reto cerrado más reciente pero VACÍO no le roba el sitio a uno anterior con participaciones: se
 * salta, porque ofrecer una vista cuyo único contenido es "no hay nada" es una pestaña muerta. Una sola
 * consulta (`some` = EXISTS), sin traer retos para descartarlos luego. `null` si no hay ninguno.
 *
 * `id` desempata el orden: dos cierres del mismo barrido comparten `closedAt` al milisegundo, y sin
 * desempate la pestaña podría cambiar de reto entre dos cargas de la misma página.
 */
export async function ultimoRetoConTop(
  db: PrismaClient,
): Promise<{ id: string; title: string; publicCode: string } | null> {
  return db.challenge.findFirst({
    where: {
      closedAt: { not: null },
      deletedAt: null,
      eliminacionProgramadaEn: null,
      submissions: { some: PARTICIPACION_QUE_CUENTA },
    },
    orderBy: [{ closedAt: "desc" }, { id: "desc" }],
    select: { id: true, title: true, publicCode: true },
  });
}

/**
 * TOP del reto: las `limite` primeras participaciones por votos, con la MISMA regla de orden que usó
 * el cierre (`ordenarParaCierre`, reutilizada). Por defecto 20, que es el tamaño que premia con
 * puntos de top-20.
 *
 * Se ordena en memoria a propósito y no en SQL: la regla de orden ya existe, es pura y está probada,
 * y duplicarla como `ORDER BY` sería tener dos definiciones del mismo criterio esperando a divergir.
 * El conjunto está acotado por reto (una participación por usuario), así que traerlo entero no es un
 * problema de escala; el que sí lo sería —el ranking mensual, que crece con TODA la plataforma— es el
 * que va por keyset contra un índice.
 */
export async function topDelReto(
  db: PrismaClient,
  challengeId: string,
  limite = 20,
  ahora?: Date,
): Promise<FilaTopReto[]> {
  const filas = await db.submission.findMany({
    // MISMA regla de entrada que el cierre: publicada de verdad, vídeo incluido.
    where: { challengeId, ...PARTICIPACION_QUE_CUENTA },
    select: {
      id: true,
      userId: true,
      voteCount: true,
      createdAt: true,
      // El avatar viene en la MISMA consulta, con el resto del usuario: Prisma resuelve la relación
      // de todas las filas de una vez (un `IN`), no una consulta por participación.
      user: {
        select: {
          username: true,
          displayName: true,
          image: true,
          colorNombre: true,
          deletedAt: true,
        },
      },
    },
  });

  // Los VIP del top, en UNA consulta. Va sobre TODAS las filas y no solo sobre las `limite` que
  // sobreviven al corte: el conjunto ya está acotado por reto (una participación por persona), así
  // que son los mismos ids que ya están en memoria y no cambia el coste.
  const vips = await vipsActivosEntre(
    db,
    filas.map((f) => f.userId),
    ahora,
  );

  const porId = new Map(filas.map((f) => [f.id, f]));
  const ordenables: ParticipacionCierre[] = filas.map((f) => ({
    submissionId: f.id,
    userId: f.userId,
    voteCount: f.voteCount,
    createdAt: f.createdAt,
  }));

  return ordenarParaCierre(ordenables)
    .slice(0, Math.max(limite, 0))
    .flatMap((p, i) => {
      const f = porId.get(p.submissionId);
      if (!f) return [];
      const borrada = f.user.deletedAt !== null;
      return [
        {
          submissionId: p.submissionId,
          userId: p.userId,
          // Vacío si se borró (PQA-2): el sello `del_…` no puede ni viajar al cliente —esta fila la
          // pinta una isla de cliente y sus props van en el HTML aunque no se enseñen—.
          username: borrada ? "" : f.user.username,
          displayName: borrada ? null : f.user.displayName,
          image: borrada ? null : f.user.image,
          votos: p.voteCount,
          puesto: i + 1,
          esVip: borrada ? false : vips.has(p.userId),
          colorNombre: borrada ? null : f.user.colorNombre,
          cuentaEliminada: borrada,
        },
      ];
    });
}
