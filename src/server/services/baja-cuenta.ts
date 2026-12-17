/**
 * BORRAR LA CUENTA (PBC) — server-only. La persona borra la suya, en el acto y sin vuelta atrás.
 *
 * QUÉ SE HACE CON CADA DATO lo dice `baja-inventario.ts`, columna a columna; aquí se ejecuta. Resumen:
 * la fila del `User` se queda (los ledgers, votos y resultados apuntan a ella) con sus datos personales
 * a NULL y un handle `del_<aleatorio>`; se borran sesiones, enlaces de Google, enlaces de correo, avisos,
 * comentarios, likes y el IBAN cifrado; los vídeos pasan a REMOVED y se encola su borrado en Bunny; las
 * sesiones vivas de Didit se encolan para purgar; los tres saldos van a 0 con su fila de ledger.
 *
 * ┌─ UNA TRANSACCIÓN, Y EL USER BLOQUEADO LO PRIMERO ───────────────────────────────────────────────┐
 * │ La primera sentencia es `SELECT … FROM User … FOR UPDATE`: la instantánea de la transacción se     │
 * │ toma DESPUÉS de esperar el cerrojo, así que lo que se lee a continuación (la retirada en curso, el │
 * │ incidente abierto, los saldos) es el presente. Una retirada se pide con el mismo cerrojo, así que │
 * │ «borrar» y «pedir el cobro» a la vez se ordenan: o la retirada entra antes y el borrado se niega,  │
 * │ o el borrado entra antes y la retirada ve la cuenta borrada.                                       │
 * │                                                                                                    │
 * │ Los saldos van a 0 con los MISMOS escritores del ledger (`apply…EnTx`, su núcleo sin la            │
 * │ transacción propia): fila BAJA_CUENTA y saldo en la misma transacción. Nunca un UPDATE suelto.     │
 * └────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ORDEN DE CERROJOS: `User` y después `Video` (los contadores de comentarios y likes que bajan). Ningún
 * camino bloquea un `Video` y después el `User` —el hito de likes da los puntos FUERA de su transacción,
 * a propósito (ver `likes.ts`)—, así que no hay ciclo. Los vídeos se bloquean en UNA sentencia ordenada
 * por id: dos borrados a la vez que comparten vídeos los toman en el mismo orden. Y no se toca
 * `Challenge` ni `ChallengeResult`, que el cierre bloquea ANTES que `User` (ver su nota).
 *
 * LA RENUNCIA: con saldo, la persona marca «Renuncio a X» y la página manda esas cifras. Se comparan con
 * el saldo de AHORA, con la cuenta bloqueada: si cambió entre que vio la página y pulsó (le llegó un
 * premio), no se borra y se le enseña la cifra nueva. Nadie renuncia a algo que no ha visto.
 *
 * IDEMPOTENTE: el doble clic espera el cerrojo, ve la cuenta ya borrada y devuelve `yaEstaba` sin
 * repetir nada (ni el correo). Las filas de ledger llevan además una clave por cuenta.
 *
 * Lo que NO hace, y por qué: el fichero del avatar se borra FUERA (lo hace la ruta tras confirmar: un
 * fichero no se deshace con un rollback). La contraseña se comprueba FUERA (un argon2 dentro de la
 * transacción alargaría el cerrojo del User).
 */
import "server-only";

import { randomBytes } from "node:crypto";

import { DEFAULT_CURRENCY, PALABRAS_BORRAR_CUENTA, RAZON_BAJA_CUENTA } from "@/config/constants";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { ESTADOS_RETIRADA_EN_CURSO } from "@/lib/retirada";
import { generarCodigoReferido } from "@/server/auth/codigo-referido";
import { revokeAllUserSessions } from "@/server/auth/session";
import { idiomaDelDestinatario } from "@/server/email/correo";

import { encolarBajaHecha } from "./baja-correos";
import { applyBoostCreditsEnTx, applyPointsEnTx, applyWalletEnTx } from "./ledger";
import { tieneDescuadreAbierto } from "./reconciliacion-saldos";
import { TIPO_JOB_VERIFICACION } from "./verificacion-webhook";

/** Por qué no se borra. Cada uno tiene su frase en el diccionario `api` (ver la ruta). */
export type RechazoBaja =
  | "PALABRA_NO_VALIDA"
  | "CUENTA_NO_EXISTE"
  /** Un rol del equipo (MODERATOR/ADMIN): por soporte. */
  | "NO_ES_PARTICIPANTE"
  /** Dueña de una empresa: por soporte (la empresa tiene contabilidad propia). */
  | "ES_EMPRESA"
  | "RETIRADA_EN_CURSO"
  /** Una suscripción VIP que se renueva: Stripe seguiría cobrando a una cuenta borrada. */
  | "SUSCRIPCION_ACTIVA"
  /** Un descuadre abierto (PRC): poner a 0 un saldo que no cuadra dejaría el incidente sin cerrar. */
  | "SALDO_EN_REVISION"
  /** Un saldo por debajo de cero: hay algo que aclarar antes (soporte). */
  | "SALDO_NEGATIVO"
  /** Tiene saldo y no ha marcado la renuncia. */
  | "FALTA_RENUNCIA"
  /** La renuncia no es la de ahora: el saldo cambió desde que lo vio. */
  | "SALDO_CAMBIADO"
  /** El enlace de correo no existe, ya se usó o es de otra cuenta. */
  | "ENLACE_NO_VALIDO"
  | "ENLACE_CADUCADO";

/** Lo que la persona dice que pierde, tal y como se lo enseñó la página. */
export interface Renuncia {
  monederoCents: number;
  boost: number;
  puntos: number;
}

export type ResultadoBaja =
  | {
      ok: true;
      /** Ya estaba borrada (doble clic): no se ha hecho nada, ni se manda otro correo. */
      yaEstaba: boolean;
      /** ¿Se encoló la confirmación? (a la dirección de ANTES; `false` si no tenía o ya estaba). */
      confirmacionEncolada: boolean;
      /** Para que la ruta borre el fichero del avatar después de confirmar la transacción. */
      teniaAvatar: boolean;
    }
  | { ok: false; rechazo: RechazoBaja; saldos?: Renuncia };

export interface EntradaBaja {
  userId: string;
  ahora: Date;
  /** La palabra escrita (BORRAR / DELETE / LÖSCHEN). */
  palabra: string;
  /** `null` si no marcó la casilla. */
  renuncia: Renuncia | null;
  /**
   * El HASH del token del enlace de correo, si se borra por ese camino. Se gasta DENTRO de la
   * transacción y atado a la dirección de esta cuenta: dos envíos a la vez, uno gana; si el borrado se
   * niega (una retirada en curso), el enlace sigue valiendo hasta que caduque.
   */
  enlaceHash?: string;
}

const BAJA_TX_OPTIONS = { maxWait: 5_000, timeout: 30_000 } as const;

/** Dentro de la transacción, un rechazo LANZA para deshacerla entera (devolver la confirmaría). */
class RechazoDentro extends Error {
  constructor(
    readonly rechazo: RechazoBaja,
    readonly saldos?: Renuncia,
  ) {
    super(rechazo);
  }
}

/** ¿Escribió la palabra? Sin distinguir mayúsculas ni los espacios de los lados. */
export function esPalabraDeBorrar(texto: string): boolean {
  const t = texto.trim().toLocaleUpperCase("de");
  return (PALABRAS_BORRAR_CUENTA as readonly string[]).includes(t);
}

/** El handle de una cuenta borrada: neutro, válido (`^[a-z0-9._]{3,30}$`) y sin nada de la persona. */
function handleDeBaja(): string {
  return `del_${randomBytes(12).toString("hex").slice(0, 16)}`;
}

interface FilaBloqueada {
  role: string;
  deletedAt: Date | null;
  esCuentaEmpresa: boolean | number;
  email: string | null;
  emailPendiente: string | null;
  idioma: string | null;
  image: string | null;
  pointsBalance: number;
  walletBalanceCents: number;
  boostBalance: number;
}

export async function borrarCuenta(db: PrismaClient, entrada: EntradaBaja): Promise<ResultadoBaja> {
  if (!esPalabraDeBorrar(entrada.palabra)) return { ok: false, rechazo: "PALABRA_NO_VALIDA" };
  const { userId, ahora } = entrada;

  try {
    return await db.$transaction(async (tx) => {
      // 1. La cuenta, BLOQUEADA, como primera sentencia (ver la cabecera).
      const [u] = await tx.$queryRaw<FilaBloqueada[]>(
        Prisma.sql`SELECT \`role\`, \`deletedAt\`, \`esCuentaEmpresa\`, \`email\`, \`emailPendiente\`,
                          \`idioma\`, \`image\`, \`pointsBalance\`, \`walletBalanceCents\`, \`boostBalance\`
                     FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`,
      );
      if (!u) throw new RechazoDentro("CUENTA_NO_EXISTE");
      if (u.deletedAt !== null) {
        return { ok: true, yaEstaba: true, confirmacionEncolada: false, teniaAvatar: false };
      }

      // 2. El enlace de correo, gastado aquí y atado a ESTA cuenta (su dirección de ahora).
      if (entrada.enlaceHash !== undefined) {
        const fila = await tx.verificationToken.findFirst({
          where: { token: entrada.enlaceHash, purpose: "ACCOUNT_DELETE" },
          select: { identifier: true, expires: true },
        });
        if (!fila || u.email === null || fila.identifier !== u.email) {
          throw new RechazoDentro("ENLACE_NO_VALIDO");
        }
        if (fila.expires.getTime() < ahora.getTime()) throw new RechazoDentro("ENLACE_CADUCADO");
        const gastado = await tx.verificationToken.deleteMany({
          where: { token: entrada.enlaceHash, purpose: "ACCOUNT_DELETE" },
        });
        // El DELETE ve la última versión confirmada: de dos envíos a la vez, solo uno borra 1 fila.
        if (gastado.count !== 1) throw new RechazoDentro("ENLACE_NO_VALIDO");
      }

      // 3. Quién no se borra por aquí.
      if (u.role !== "USER") throw new RechazoDentro("NO_ES_PARTICIPANTE");
      if (
        Boolean(u.esCuentaEmpresa) ||
        (await tx.empresa.count({ where: { ownerUserId: userId } }))
      ) {
        throw new RechazoDentro("ES_EMPRESA");
      }

      // 4. El dinero, con la cuenta bloqueada.
      const retiradas = await tx.withdrawal.count({
        where: { userId, status: { in: [...ESTADOS_RETIRADA_EN_CURSO] } },
      });
      if (retiradas > 0) throw new RechazoDentro("RETIRADA_EN_CURSO");
      const vip = await tx.subscription.findUnique({
        where: { userId },
        select: { estado: true, periodoFin: true },
      });
      if (vip && vip.estado === "ACTIVA" && vip.periodoFin.getTime() > ahora.getTime()) {
        throw new RechazoDentro("SUSCRIPCION_ACTIVA");
      }
      if (await tieneDescuadreAbierto(tx, userId)) throw new RechazoDentro("SALDO_EN_REVISION");

      const saldos: Renuncia = {
        monederoCents: Number(u.walletBalanceCents),
        boost: Number(u.boostBalance),
        puntos: Number(u.pointsBalance),
      };
      if (saldos.monederoCents < 0 || saldos.boost < 0 || saldos.puntos < 0) {
        throw new RechazoDentro("SALDO_NEGATIVO");
      }
      const conSaldo = saldos.monederoCents > 0 || saldos.boost > 0 || saldos.puntos > 0;
      if (conSaldo) {
        if (entrada.renuncia === null) throw new RechazoDentro("FALTA_RENUNCIA", saldos);
        const r = entrada.renuncia;
        if (
          r.monederoCents !== saldos.monederoCents ||
          r.boost !== saldos.boost ||
          r.puntos !== saldos.puntos
        ) {
          throw new RechazoDentro("SALDO_CAMBIADO", saldos);
        }
      }

      // 5. Los tres saldos a 0, cada uno con su fila (los escritores de siempre, en esta transacción).
      if (saldos.puntos > 0) {
        await applyPointsEnTx(tx, {
          userId,
          delta: -saldos.puntos,
          reason: RAZON_BAJA_CUENTA,
          refType: "USER",
          refId: userId,
          idempotencyKey: `baja:puntos:${userId}`,
        });
      }
      if (saldos.boost > 0) {
        await applyBoostCreditsEnTx(tx, {
          userId,
          delta: -saldos.boost,
          reason: RAZON_BAJA_CUENTA,
          idempotencyKey: `baja:boost:${userId}`,
        });
      }
      if (saldos.monederoCents > 0) {
        // La moneda de SUS movimientos (todas las filas de una persona comparten moneda: la
        // reconciliación lo vigila). Con saldo hay al menos una fila.
        const previa = await tx.walletLedger.findFirst({
          where: { userId },
          select: { currency: true },
        });
        await applyWalletEnTx(tx, {
          userId,
          amountCents: -saldos.monederoCents,
          currency: previa?.currency ?? DEFAULT_CURRENCY,
          entryType: "DEBIT",
          refType: RAZON_BAJA_CUENTA,
          refId: userId,
          idempotencyKey: `baja:monedero:${userId}`,
        });
      }

      // 6. Los vídeos: fuera de todas partes, y su borrado en Bunny encolado. Los que retiró la
      //    moderación se conservan como material (el barrido de huérfanos tampoco los toca).
      const videos = await tx.video.findMany({
        where: { userId },
        select: { id: true, bunnyVideoId: true, status: true },
      });
      const vivos = videos.filter((v) => v.status !== "REMOVED");
      if (videos.length > 0) {
        await tx.video.updateMany({
          where: { userId },
          data: { title: null },
        });
      }
      if (vivos.length > 0) {
        await tx.video.updateMany({
          where: { id: { in: vivos.map((v) => v.id) } },
          data: { status: "REMOVED" },
        });
        await tx.job.createMany({
          data: vivos.map((v) => ({
            type: "BUNNY_DELETE_VIDEO" as const,
            payload: { bunnyVideoId: v.bunnyVideoId },
            runAt: ahora,
            idempotencyKey: `bunny:delete:${v.bunnyVideoId}`,
          })),
          skipDuplicates: true,
        });
      }

      // 7. Sus participaciones en retos SIN CERRAR se retiran (como cuando borra su vídeo): dejan de
      //    competir y un premio nunca va a una cuenta borrada. Las de retos cerrados son su resultado.
      await tx.submission.updateMany({
        where: { userId, retiradaMotivo: null, challenge: { closedAt: null } },
        data: { status: "REMOVED", retiradaMotivo: "DUENO", retiradaEn: ahora },
      });

      // 8. Comentarios y likes: se borran, y los contadores de los vídeos bajan con ellos.
      const comentarios = await tx.comment.findMany({
        where: { userId },
        select: { id: true, videoId: true, retiradoEn: true, ocultoAutoEn: true },
      });
      const likes = await tx.like.findMany({ where: { userId }, select: { videoId: true } });
      const tocados = [
        ...new Set([...comentarios.map((c) => c.videoId), ...likes.map((l) => l.videoId)]),
      ].sort();
      if (tocados.length > 0) {
        // UNA sentencia, en orden de id: los cerrojos de los vídeos siempre en el mismo orden.
        await tx.$queryRaw(
          Prisma.sql`SELECT \`id\` FROM \`Video\` WHERE \`id\` IN (${Prisma.join(tocados)}) ORDER BY \`id\` FOR UPDATE`,
        );
      }
      // `commentCount` cuenta los visibles: ni retirados ni auto-ocultos (ver comentarios.ts).
      const comentariosQueCuentan = contarPor(
        comentarios.filter((c) => c.retiradoEn === null && c.ocultoAutoEn === null),
      );
      for (const [videoId, n] of comentariosQueCuentan) {
        await tx.video.update({
          where: { id: videoId },
          data: { commentCount: { decrement: n } },
        });
      }
      for (const [videoId, n] of contarPor(likes)) {
        await tx.video.update({ where: { id: videoId }, data: { likeCount: { decrement: n } } });
      }
      if (comentarios.length > 0) {
        const ids = comentarios.map((c) => c.id);
        // Los avisos de OTROS que llevan su handle: el handle queda libre y otra persona podría
        // cogerlo, así que el aviso pasaría a nombrarla a ella.
        await tx.notification.deleteMany({
          where: { tipo: "COMENTARIO", refType: "COMMENT", refId: { in: ids } },
        });
        await tx.comment.deleteMany({ where: { id: { in: ids } } });
      }
      await tx.like.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({
        where: { tipo: "TOQUE", refType: "USER", refId: userId },
      });
      await tx.notification.deleteMany({ where: { userId } });

      // 9. Acceso: sesiones, Google, enlaces de correo pendientes, el IBAN cifrado.
      await revokeAllUserSessions(tx, userId);
      await tx.account.deleteMany({ where: { userId } });
      const direcciones = [u.email, u.emailPendiente].filter((d): d is string => d !== null);
      if (direcciones.length > 0) {
        await tx.verificationToken.deleteMany({ where: { identifier: { in: direcciones } } });
      }
      await tx.paymentMethod.deleteMany({ where: { userId } });

      // 10. Didit: cada sesión que siga viva se purga (el job ve la cuenta borrada y solo borra).
      const sinPurgar = await tx.verificacionIdentidad.findMany({
        where: { userId, purgadaEn: null },
        select: { id: true },
      });
      if (sinPurgar.length > 0) {
        await tx.job.createMany({
          data: sinPurgar.map(
            (v) =>
              ({
                type: TIPO_JOB_VERIFICACION,
                payload: { verificacionId: v.id },
                runAt: ahora,
                idempotencyKey: `baja:didit:${v.id}`,
              }) as const,
          ),
          skipDuplicates: true,
        });
      }

      // 10b. PDC: la HUELLA del documento se CONSERVA (antifraude: el panel avisa si el mismo documento
      //      vuelve), pero deja de ser «la viva»: este documento ya no bloquea a nadie. Así la misma
      //      persona puede volver a registrarse y verificarse con él.
      await tx.documentoHuella.updateMany({ where: { userId }, data: { huellaViva: null } });

      // 10c. PDC: sus RETIRADAS pierden `datosPago` (a qué cuenta se pagó y a nombre de quién, cifrado).
      //      TODAS: con una en curso no se llega aquí (paso 4). Se quedan el importe, la moneda, las
      //      fechas, el estado y la `pista`; el ledger no se toca, así que la reconciliación sigue
      //      cuadrando. La huella del IBAN (`IbanHuella`) se conserva: sigue bloqueando hasta que el
      //      equipo la desligue.
      await tx.withdrawal.updateMany({ where: { userId }, data: { datosPago: null } });

      // 11. La fila: datos personales fuera (ver `baja-inventario`, columna a columna).
      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: ahora,
          email: null,
          emailVerified: null,
          emailPendiente: null,
          username: handleDeBaja(),
          displayName: null,
          image: null,
          bio: null,
          website: null,
          instagram: null,
          youtube: null,
          passwordHash: null,
          referralCode: generarCodigoReferido(),
          birthDate: null,
          rachaInicioEn: null,
          rachaUltimoEn: null,
          colorNombre: null,
          zonaHoraria: null,
          idioma: null,
          identidadAprobadaId: null,
          identidadAprobadaEntorno: null,
          identidadMenorEn: null,
          identidadDuplicadaEn: null,
          nombreVerificadoCifrado: null,
        },
      });

      // 12. La traza: solo el id. Nada que nombre a la persona.
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: "CUENTA_BORRADA",
          targetType: "USER",
          targetId: userId,
          metadata: {},
        },
      });

      // 13. La confirmación, a la dirección de antes y en su idioma, en ESTA transacción: si el
      //     borrado se deshace, el correo no sale; si se confirma, no se pierde.
      if (u.email !== null) {
        await encolarBajaHecha(tx, {
          userId,
          email: u.email,
          idioma: idiomaDelDestinatario(u.idioma),
          ahora,
        });
      }

      return {
        ok: true,
        yaEstaba: false,
        confirmacionEncolada: u.email !== null,
        teniaAvatar: u.image !== null,
      };
    }, BAJA_TX_OPTIONS);
  } catch (e) {
    if (e instanceof RechazoDentro) {
      return e.saldos === undefined
        ? { ok: false, rechazo: e.rechazo }
        : { ok: false, rechazo: e.rechazo, saldos: e.saldos };
    }
    throw e;
  }
}

/** Cuántas filas hay por vídeo. */
function contarPor(filas: readonly { videoId: string }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of filas) m.set(f.videoId, (m.get(f.videoId) ?? 0) + 1);
  return m;
}

/**
 * LO QUE ENSEÑA LA PÁGINA antes de borrar: los saldos a los que se renuncia y lo que impide borrar.
 * Sin cerrojo (es una vista): la transacción del borrado lo vuelve a comprobar todo con el User
 * bloqueado, y si algo cambió entre medias, se niega y se lo dice.
 */
export async function estadoParaBorrar(
  db: PrismaClient,
  userId: string,
  ahora: Date,
): Promise<{
  saldos: Renuncia;
  /** La moneda de su monedero (la de sus movimientos; sin ninguno, la de por defecto). */
  moneda: string;
  impide: RechazoBaja | null;
  tienePassword: boolean;
  email: string | null;
} | null> {
  const u = await db.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: {
      role: true,
      esCuentaEmpresa: true,
      passwordHash: true,
      pointsBalance: true,
      walletBalanceCents: true,
      boostBalance: true,
      email: true,
    },
  });
  if (!u) return null;
  const saldos: Renuncia = {
    monederoCents: u.walletBalanceCents,
    boost: u.boostBalance,
    puntos: u.pointsBalance,
  };
  const [empresa, retiradas, vip, descuadre, movimiento] = await Promise.all([
    db.empresa.count({ where: { ownerUserId: userId } }),
    db.withdrawal.count({ where: { userId, status: { in: [...ESTADOS_RETIRADA_EN_CURSO] } } }),
    db.subscription.findUnique({ where: { userId }, select: { estado: true, periodoFin: true } }),
    tieneDescuadreAbierto(db, userId),
    db.walletLedger.findFirst({ where: { userId }, select: { currency: true } }),
  ]);
  const impide: RechazoBaja | null =
    u.role !== "USER"
      ? "NO_ES_PARTICIPANTE"
      : u.esCuentaEmpresa || empresa > 0
        ? "ES_EMPRESA"
        : retiradas > 0
          ? "RETIRADA_EN_CURSO"
          : vip && vip.estado === "ACTIVA" && vip.periodoFin.getTime() > ahora.getTime()
            ? "SUSCRIPCION_ACTIVA"
            : descuadre
              ? "SALDO_EN_REVISION"
              : saldos.monederoCents < 0 || saldos.boost < 0 || saldos.puntos < 0
                ? "SALDO_NEGATIVO"
                : null;
  return {
    saldos,
    moneda: movimiento?.currency ?? DEFAULT_CURRENCY,
    impide,
    tienePassword: u.passwordHash !== null,
    email: u.email,
  };
}

/** El estado HTTP de cada rechazo: lo que la persona puede arreglar (400), lo que hoy lo impide (409). */
export const ESTADO_HTTP_BAJA: Record<RechazoBaja, number> = {
  PALABRA_NO_VALIDA: 400,
  FALTA_RENUNCIA: 400,
  ENLACE_NO_VALIDO: 400,
  ENLACE_CADUCADO: 400,
  CUENTA_NO_EXISTE: 404,
  NO_ES_PARTICIPANTE: 403,
  ES_EMPRESA: 403,
  RETIRADA_EN_CURSO: 409,
  SUSCRIPCION_ACTIVA: 409,
  SALDO_EN_REVISION: 409,
  SALDO_NEGATIVO: 409,
  SALDO_CAMBIADO: 409,
};

/**
 * El fichero del avatar, DESPUÉS de confirmar el borrado (un fichero no se deshace con un rollback).
 * Si no está (nunca subió uno, o ya se borró), no es un fallo. El nombre lo fija la ruta del avatar:
 * `<userId>.webp`, sin nada que venga de fuera.
 */
export async function borrarFicheroAvatar(dir: string, userId: string): Promise<void> {
  const { unlink } = await import("node:fs/promises");
  const { join } = await import("node:path");
  try {
    await unlink(join(dir, `${userId}.webp`));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

/**
 * ¿De qué cuenta es este enlace? Por el HASH del token y su propósito, y solo si la cuenta sigue viva.
 * No mira la caducidad ni gasta nada: eso lo hace `borrarCuenta`, dentro de su transacción. Lo usan la
 * página de confirmar (para enseñar los saldos) y su ruta (para saber qué cuenta borrar).
 */
export async function cuentaDelEnlace(
  db: PrismaClient,
  enlaceHash: string,
): Promise<string | null> {
  const fila = await db.verificationToken.findFirst({
    where: { token: enlaceHash, purpose: "ACCOUNT_DELETE" },
    select: { identifier: true },
  });
  if (!fila) return null;
  const u = await db.user.findFirst({
    where: { email: fila.identifier, deletedAt: null },
    select: { id: true },
  });
  return u?.id ?? null;
}
