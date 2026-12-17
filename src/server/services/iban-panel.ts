/**
 * BUSCAR Y DESLIGAR UN IBAN (PV4 · F2) — el panel del admin. server-only.
 *
 * «Un IBAN, una cuenta» es para siempre (decisión 3): el IBAN queda ligado a la primera cuenta que lo
 * usó aunque esta borre o reemplace el método. La única salida es esta: el admin busca el IBAN, ve a qué
 * cuenta está ligado y lo DESLIGA con un motivo. Después, otra cuenta puede añadirlo.
 *
 * ┌─ EL IBAN QUE ESCRIBE EL ADMIN NO SE QUEDA EN NINGUNA PARTE ───────────────────────────────────┐
 * │ Se normaliza y se convierte en su HUELLA aquí dentro, y lo que viaja después —la respuesta,   │
 * │ el formulario de desligar, el `AuditLog`, el aviso— es la huella y la PISTA (los últimos      │
 * │ cuatro), nunca el IBAN. Ni se guarda, ni se escribe en un log, ni vuelve entero.              │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * NO SE DESLIGA CON UN COBRO EN CURSO a esa cuenta bancaria: la retirada ya pedida lleva su copia de los
 * datos y seguiría adelante, pero soltar el IBAN mientras tanto dejaría que otra cuenta lo reclamara
 * con un pago todavía en vuelo hacia él. Primero se resuelve el cobro.
 */
import "server-only";

import { AJUSTE_NOTA_MAX } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import { canonicasDeBusqueda, leerDatosCobro } from "@/lib/datos-cobro";
import { avisoIbanDesligado } from "@/lib/notificaciones";
import { estadoTitularVisible, type EstadoTitularVisible } from "@/lib/titular-coincide";
import type { Db } from "@/server/db/types";
import { configIdentidad } from "@/server/identidad-verificada";
import {
  descifrarDatoDePago,
  huellasCuenta,
  huellasDeBusqueda,
} from "@/server/security/cifrado-pagos";

import { emitirAviso } from "./notificaciones";

/** Los estados de un cobro que todavía no ha terminado: el dinero aún puede ir hacia esa cuenta. */
const EN_CURSO = ["PENDING", "APPROVED", "PROCESSING"] as const;

/**
 * Lo que el admin puede escribir: un IBAN o una CLABE, o dos datos separados por un espacio (número de
 * ruta, sort code, BSB o BIC, y la cuenta). PCI: «una cuenta bancaria, una cuenta» vale ya para
 * cualquier tipo de cuenta de Wise, no solo para un IBAN (`canonicasDeBusqueda`).
 */
export function ibanBuscable(texto: string): boolean {
  return canonicasDeBusqueda(texto).length > 0;
}

export interface IbanLigado {
  huella: string;
  pista: string;
  ligadoEn: Date;
  cuenta: { id: string; username: string; displayName: string | null };
  /** Los métodos de ESA cuenta que usan este IBAN (puede haber varios, o ninguno ya). */
  metodos: { id: string; pista: string; createdAt: Date; comprobacion: EstadoTitularVisible }[];
  /** Cobros de esa cuenta a este IBAN que aún no han terminado: con alguno, no se desliga. */
  retiradasEnCurso: number;
}

/** ¿Cuántos cobros sin terminar de esta cuenta van a este IBAN? Descifra solo los suyos en curso. */
async function retiradasEnCursoA(db: Db, userId: string, huella: string): Promise<number> {
  const filas = await db.withdrawal.findMany({
    where: { userId, status: { in: [...EN_CURSO] } },
    select: { datosPago: true },
  });
  return filas.filter((w) => {
    // PDC: sin datos (los de una cuenta borrada) no va a ningún IBAN. Una borrada no tiene cobros en
    // curso (el borrado se niega con uno), así que aquí no debería llegar ninguna.
    if (w.datosPago === null) return false;
    try {
      const d = leerDatosCobro(descifrarDatoDePago(w.datosPago));
      // Ilegible: «en curso», como el que no descifra. Con TODAS sus huellas (PRS): la ligada puede
      // ser de una clave de huella retirada. Y de cualquier tipo de cuenta (PCI), no solo IBAN.
      return d === null || huellasCuenta(d).includes(huella);
    } catch {
      // Uno que no descifra cuenta como «en curso»: ante la duda, no se desliga.
      return true;
    }
  }).length;
}

/**
 * BUSCA un IBAN por sus huellas (la actual y las de las claves de huella retiradas, PRS: un IBAN ligado
 * con una vieja sigue apareciendo). Un IBAN tiene UNA fila (`ligarIban`). `null` = no está ligado.
 */
export async function buscarIbanLigado(db: PrismaClient, iban: string): Promise<IbanLigado | null> {
  const fila = await db.ibanHuella.findFirst({
    // Las huellas de cada forma que puede ser lo escrito (PCI): un IBAN da las mismas que `huellasIban`.
    where: { huella: { in: huellasDeBusqueda(iban) } },
    select: {
      huella: true,
      pista: true,
      creadaEn: true,
      user: {
        select: { id: true, username: true, displayName: true, identidadAprobadaId: true },
      },
    },
  });
  if (!fila) return null;
  const huella = fila.huella;
  const [metodos, retiradasEnCurso] = await Promise.all([
    db.paymentMethod.findMany({
      where: { userId: fila.user.id, ibanHuella: huella },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        pista: true,
        createdAt: true,
        verificacionId: true,
        titularRevisionDesde: true,
        ibanHuella: true,
      },
    }),
    retiradasEnCursoA(db, fila.user.id, huella),
  ]);
  const exigida = configIdentidad().exigida;
  return {
    huella,
    pista: fila.pista,
    ligadoEn: fila.creadaEn,
    cuenta: {
      id: fila.user.id,
      username: fila.user.username ?? "(sin alias)",
      displayName: fila.user.displayName,
    },
    metodos: metodos.map((m) => ({
      id: m.id,
      pista: m.pista,
      createdAt: m.createdAt,
      comprobacion: estadoTitularVisible(m, fila.user.identidadAprobadaId, exigida),
    })),
    retiradasEnCurso,
  };
}

export type RechazoDesligar =
  | "MOTIVO_OBLIGATORIO"
  /** Ya no está ligado, o lo está a otra cuenta que la que el admin tenía en pantalla. */
  | "NO_LIGADO"
  | "RETIRADA_EN_CURSO";

export type ResultadoDesligar =
  { ok: true; metodosBorrados: number } | { ok: false; rechazo: RechazoDesligar };

/**
 * DESLIGA el IBAN (por su huella) de la cuenta que el admin tenía en pantalla. Una transacción: `User`
 * FOR UPDATE, la fila de `IbanHuella` FOR UPDATE (tiene que seguir siendo de ESA cuenta), los cobros en
 * curso, el borrado de la fila y de los métodos de esa cuenta con esa huella, el `AuditLog` y el aviso.
 */
export async function desligarIban(
  db: PrismaClient,
  entrada: { huella: string; userId: string; adminId: string; motivo: string; ahora: Date },
): Promise<ResultadoDesligar> {
  const motivo = entrada.motivo.trim().slice(0, AJUSTE_NOTA_MAX);
  if (motivo.length === 0) return { ok: false, rechazo: "MOTIVO_OBLIGATORIO" };

  return db.$transaction(async (tx): Promise<ResultadoDesligar> => {
    await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${entrada.userId} FOR UPDATE`;
    const [ligado] = await tx.$queryRaw<
      Array<{ userId: string; pista: string }>
    >`SELECT \`userId\`, \`pista\` FROM \`IbanHuella\` WHERE \`huella\` = ${entrada.huella} FOR UPDATE`;
    if (!ligado || ligado.userId !== entrada.userId) return { ok: false, rechazo: "NO_LIGADO" };

    if ((await retiradasEnCursoA(tx, entrada.userId, entrada.huella)) > 0) {
      return { ok: false, rechazo: "RETIRADA_EN_CURSO" };
    }

    const borrados = await tx.paymentMethod.deleteMany({
      where: { userId: entrada.userId, ibanHuella: entrada.huella },
    });
    await tx.ibanHuella.delete({ where: { huella: entrada.huella } });

    // LA TRAZA: quién, de qué cuenta, la huella y la pista, y por qué. NUNCA el IBAN.
    const auditoria = await tx.auditLog.create({
      data: {
        actorId: entrada.adminId,
        action: "IBAN_DESLIGADO",
        targetType: "USER",
        targetId: entrada.userId,
        metadata: {
          huella: entrada.huella,
          pista: ligado.pista,
          motivo,
          metodosBorrados: borrados.count,
        },
      },
      select: { id: true },
    });
    await emitirAviso(tx, entrada.userId, avisoIbanDesligado(auditoria.id, ligado.pista));
    return { ok: true, metodosBorrados: borrados.count };
  });
}
