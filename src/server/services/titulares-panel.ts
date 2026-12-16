/**
 * LOS TITULARES POR REVISAR (PV4 · F1) — el panel del admin. server-only.
 *
 * Un método de cobro cuyo titular no coincide con el nombre del documento (o está en otro alfabeto, o
 * comparte cuenta bancaria con otra cuenta de antes de la PV4) se GUARDA en revisión y no sirve para
 * cobrar. Aquí el admin lo ve y decide:
 *  - APROBAR: el método queda comprobado contra la aprobación de identidad de AHORA y ya cobra.
 *  - RECHAZAR (con motivo): el método se BORRA, como lo borraría su dueño. El IBAN sigue ligado a esta
 *    cuenta (decisión 3: «un IBAN, una cuenta» es para siempre; para soltarlo está «Desligar», F2).
 * Las dos escriben un `AuditLog`, un aviso en la campana y un correo, en la MISMA transacción.
 *
 * ┌─ EL NOMBRE VERIFICADO SE DESCIFRA AQUÍ, Y SOLO PARA EL ADMIN ─────────────────────────────────┐
 * │ Es uno de los tres sitios donde se descifra (los otros: el comparador y el detalle de una     │
 * │ retirada; lo vigila `tests/titular-censo`). Sale hacia la página del panel y a ningún otro    │
 * │ sitio: ni a un log, ni al `AuditLog`, ni al aviso, ni al correo. A la persona no se le enseña │
 * │ nunca (decisión 4).                                                                           │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * MISMO CERROJO QUE TODO LO DEL TITULAR: `User` FOR UPDATE primero. Una aprobación de identidad que
 * revalida, una retirada que se pide, un método que se guarda y esta decisión no se cruzan.
 */
import "server-only";

import { AJUSTE_NOTA_MAX, MARGEN_METODO_ILEGIBLE_MS } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Idioma } from "@/lib/formato";
import { avisoTitularRevisado } from "@/lib/notificaciones";
import { aliasParaPanel, esCuentaViva } from "@/lib/cuenta-eliminada";
import { leerDatosCobro, titularDeDatos } from "@/lib/datos-cobro";
import { nombreVerificadoEnUnaLinea } from "@/lib/titular-coincide";
import type { Db } from "@/server/db/types";
import { correoEn, idiomaDelDestinatario, type CorreoListo } from "@/server/email/correo";
import { enlaceCorreo, renderCorreoHtml, textosCorreo } from "@/server/email/plantilla";
import { enqueueEmail } from "@/server/email/send";
import { descifrarDatoDePago, descifrarNombreVerificado } from "@/server/security/cifrado-pagos";

import { emitirAviso } from "./notificaciones";

/** Filas por página de la lista. */
const LIMITE = 25;

/** EL CONTADOR del panel: la misma condición que la lista (índice `[titularRevisionDesde, id]`). */
export function contarTitularesPorRevisar(db: Db): Promise<number> {
  return db.paymentMethod.count({ where: { titularRevisionDesde: { not: null } } });
}

/**
 * LOS MÉTODOS DE COBRO ILEGIBLES (PCK): sin huella del IBAN pasado el margen. El relleno del worker los
 * salta y los apunta en el log por id; aquí se CUENTAN para que no se queden en el log. No se cobra con
 * ellos (`metodoCobrable`). Va por el índice de `ibanHuella`: la cadena vacía es un rango corto.
 */
export function contarMetodosIlegibles(db: Db, ahora: Date): Promise<number> {
  return db.paymentMethod.count({
    where: {
      ibanHuella: "",
      createdAt: { lt: new Date(ahora.getTime() - MARGEN_METODO_ILEGIBLE_MS) },
    },
  });
}

export interface TitularPorRevisar {
  id: string;
  userId: string;
  /** Su @, o `null` si la cuenta se borró o ya no está: se pinta «Cuenta eliminada», nunca `del_…`. */
  username: string | null;
  displayName: string | null;
  /** El nombre del documento, en una línea. `null` si la cuenta no tiene identidad aprobada. */
  nombreVerificado: string | null;
  /** El titular escrito, descifrado. */
  titular: string;
  pista: string;
  desde: Date;
  /** El IBAN está ligado a OTRA cuenta (un método de antes de la PV4): aprobar no se permite. */
  ibanDeOtraCuenta: boolean;
}

/** Cursor: `ms.id` de `titularRevisionDesde` (la más ANTIGUA primero: es la que más espera). */
function leerCursor(raw: string | null | undefined): { ms: number; id: string } | null {
  const m = raw ? /^(\d{1,15})\.([A-Za-z0-9_-]{1,64})$/.exec(raw) : null;
  if (!m?.[1] || !m[2]) return null;
  const ms = Number(m[1]);
  return Number.isSafeInteger(ms) ? { ms, id: m[2] } : null;
}

/** LA LISTA, por keyset sobre `[titularRevisionDesde, id]`, de la más antigua a la más nueva. */
export async function listarTitularesPorRevisar(
  db: PrismaClient,
  opts: { cursor?: string | null } = {},
): Promise<{ items: TitularPorRevisar[]; proximoCursor: string | null }> {
  const desde = leerCursor(opts.cursor);
  const filas = await db.paymentMethod.findMany({
    where: {
      titularRevisionDesde: { not: null },
      ...(desde
        ? {
            OR: [
              { titularRevisionDesde: { gt: new Date(desde.ms) } },
              { titularRevisionDesde: new Date(desde.ms), id: { gt: desde.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ titularRevisionDesde: "asc" }, { id: "asc" }],
    take: LIMITE + 1,
    select: {
      id: true,
      userId: true,
      datosPago: true,
      pista: true,
      titularRevisionDesde: true,
      ibanHuella: true,
    },
  });
  const hayMas = filas.length > LIMITE;
  const pagina = hayMas ? filas.slice(0, LIMITE) : filas;

  const [usuarios, ligados] = await Promise.all([
    db.user.findMany({
      where: { id: { in: [...new Set(pagina.map((f) => f.userId))] } },
      select: {
        id: true,
        username: true,
        displayName: true,
        deletedAt: true,
        nombreVerificadoCifrado: true,
      },
    }),
    db.ibanHuella.findMany({
      where: { huella: { in: pagina.map((f) => f.ibanHuella).filter((h) => h !== "") } },
      select: { huella: true, userId: true },
    }),
  ]);
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  const dueno = new Map(ligados.map((l) => [l.huella, l.userId]));

  const items = pagina.map((f): TitularPorRevisar => {
    // Una cuenta borrada no se nombra (la regla, en `lib/cuenta-eliminada`): ni su sello `del_…`
    // ni lo que quede de ella. Su método no cobra nunca: se ve que está, pero no de quién era.
    const fila = porId.get(f.userId);
    const u = esCuentaViva(fila) ? fila : undefined;
    return {
      id: f.id,
      userId: f.userId,
      username: aliasParaPanel(fila),
      displayName: u?.displayName ?? null,
      nombreVerificado: u?.nombreVerificadoCifrado
        ? descifrarOAviso(() =>
            nombreVerificadoEnUnaLinea(descifrarNombreVerificado(u.nombreVerificadoCifrado!)),
          )
        : null,
      titular: descifrarOAviso(() => {
        const d = leerDatosCobro(descifrarDatoDePago(f.datosPago));
        return d ? titularDeDatos(d) : "";
      }),
      pista: f.pista,
      desde: f.titularRevisionDesde!,
      ibanDeOtraCuenta: (dueno.get(f.ibanHuella) ?? f.userId) !== f.userId,
    };
  });
  const ultima = pagina[pagina.length - 1];
  return {
    items,
    proximoCursor:
      hayMas && ultima ? `${ultima.titularRevisionDesde!.getTime()}.${ultima.id}` : null,
  };
}

/** Un dato que no descifra no tumba la lista: se marca y se sigue (sin el error ni el valor). */
function descifrarOAviso(fn: () => string): string {
  try {
    return fn();
  } catch {
    return "No se ha podido descifrar. Revisa la clave de pagos.";
  }
}

export type RechazoRevision =
  | "NO_EXISTE"
  /** Ya no estaba en revisión: otro admin decidió antes, o una aprobación nueva la resolvió. */
  | "YA_REVISADO"
  /** La cuenta no tiene ahora una identidad aprobada con la que dejarlo comprobado. */
  | "SIN_IDENTIDAD"
  /** El IBAN está ligado a otra cuenta: primero hay que desligarlo (F2). */
  | "IBAN_DE_OTRA_CUENTA"
  | "MOTIVO_OBLIGATORIO";

export type ResultadoRevision = { ok: true } | { ok: false; rechazo: RechazoRevision };

/**
 * APROBAR O RECHAZAR el titular de un método en revisión. Una transacción: `User` FOR UPDATE, el método
 * (que tiene que SEGUIR en revisión), la decisión, el `AuditLog`, el aviso y el correo.
 */
export async function revisarTitular(
  db: PrismaClient,
  entrada: {
    metodoId: string;
    adminId: string;
    decision: "APROBAR" | "RECHAZAR";
    /** Obligatorio al rechazar: queda en la auditoría (no se le enseña a la persona). */
    motivo?: string | null;
    appUrl: string;
    ahora: Date;
  },
): Promise<ResultadoRevision> {
  const motivo = (entrada.motivo ?? "").trim().slice(0, AJUSTE_NOTA_MAX);
  if (entrada.decision === "RECHAZAR" && motivo.length === 0) {
    return { ok: false, rechazo: "MOTIVO_OBLIGATORIO" };
  }
  // De quién es: para bloquear SU fila primero. Se vuelve a leer dentro, ya con el cerrojo.
  const previo = await db.paymentMethod.findUnique({
    where: { id: entrada.metodoId },
    select: { userId: true },
  });
  if (!previo) return { ok: false, rechazo: "NO_EXISTE" };

  return db.$transaction(async (tx): Promise<ResultadoRevision> => {
    const [u] = await tx.$queryRaw<
      Array<{ identidadAprobadaId: string | null; email: string | null; idioma: string | null }>
    >`SELECT \`identidadAprobadaId\`, \`email\`, \`idioma\` FROM \`User\` WHERE \`id\` = ${previo.userId} FOR UPDATE`;
    const m = await tx.paymentMethod.findFirst({
      where: { id: entrada.metodoId, userId: previo.userId },
      select: { id: true, pista: true, titularRevisionDesde: true, ibanHuella: true },
    });
    if (!m || !u) return { ok: false, rechazo: "NO_EXISTE" };
    if (!m.titularRevisionDesde) return { ok: false, rechazo: "YA_REVISADO" };

    if (entrada.decision === "APROBAR") {
      if (!u.identidadAprobadaId) return { ok: false, rechazo: "SIN_IDENTIDAD" };
      const ligado = await tx.ibanHuella.findUnique({
        where: { huella: m.ibanHuella },
        select: { userId: true },
      });
      if (ligado && ligado.userId !== previo.userId) {
        return { ok: false, rechazo: "IBAN_DE_OTRA_CUENTA" };
      }
      await tx.paymentMethod.update({
        where: { id: m.id },
        data: { verificacionId: u.identidadAprobadaId, titularRevisionDesde: null },
      });
    } else {
      await tx.paymentMethod.delete({ where: { id: m.id } });
    }

    // LA TRAZA: quién, cuándo, de quién y qué método. Ni el titular, ni el nombre, ni el IBAN.
    await tx.auditLog.create({
      data: {
        actorId: entrada.adminId,
        action: entrada.decision === "APROBAR" ? "TITULAR_APROBADO" : "TITULAR_RECHAZADO",
        targetType: "PAYMENT_METHOD",
        targetId: m.id,
        metadata: {
          userId: previo.userId,
          pista: m.pista,
          ...(entrada.decision === "APROBAR"
            ? { verificacionId: u.identidadAprobadaId }
            : { motivo }),
        },
      },
    });

    const resultado = entrada.decision === "APROBAR" ? "APROBADO" : "RECHAZADO";
    await emitirAviso(tx, previo.userId, avisoTitularRevisado(m.id, resultado));
    if (u.email) {
      const idioma = idiomaDelDestinatario(u.idioma);
      await enqueueEmail(
        tx,
        correoTitularRevisado(idioma, { email: u.email, appUrl: entrada.appUrl }, resultado),
        { idempotencyKey: `titular-revisado:${m.id}:${resultado}`, runAt: entrada.ahora },
      );
    }
    return { ok: true };
  });
}

/** EL CORREO DE LA DECISIÓN, en el idioma de la persona. Puro. Sin nombres ni motivo. */
export function correoTitularRevisado(
  idioma: Idioma,
  destino: { email: string; appUrl: string },
  resultado: "APROBADO" | "RECHAZADO",
): CorreoListo {
  const tAvisos = textosCorreo(idioma, "avisos");
  const tCorreos = textosCorreo(idioma, "correos");
  const titulo =
    resultado === "APROBADO" ? tAvisos("titularAprobado") : tAvisos("titularRechazado");
  const cuerpo =
    resultado === "APROBADO"
      ? tCorreos("titular_aprobadoCuerpo")
      : tCorreos("titular_rechazadoCuerpo");
  const cta = {
    texto: tCorreos("titular_cta"),
    href: enlaceCorreo(destino.appUrl, idioma, "/wallet"),
  };
  return correoEn(idioma, {
    to: destino.email,
    subject: titulo,
    text: [titulo, "", cuerpo, "", cta.href].join("\n"),
    html: renderCorreoHtml({ preheader: cuerpo, titulo, intro: cuerpo, cta, notas: [] }, idioma),
  });
}
