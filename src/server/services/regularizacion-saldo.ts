/**
 * RECALCULAR UN SALDO DESDE SU LEDGER (PRC · corrección, decisión de Junior del 11 dic).
 *
 * ┌─ EL ÚNICO QUE ESCRIBE UN SALDO SIN INSERTAR UNA FILA DE LEDGER ───────────────────────────────┐
 * │ La verdad contable es la SUMA DEL LEDGER; el saldo de `User` (o de `Empresa`) es un caché. Un   │
 * │ descuadre es un caché roto, y lo que lo arregla no es un movimiento más (el ajuste del panel     │
 * │ escribe la fila Y mueve el saldo en lo mismo: la diferencia se queda igual), sino RECALCULAR el │
 * │ caché desde el ledger. Por eso este servicio no inventa ninguna cifra: copia la que ya está.     │
 * │ Fuera de `ledger.ts`, `creditos.ts` y este fichero, nadie escribe un saldo                       │
 * │ (lo vigila `tests/escritores-de-saldo`).                                                         │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SOLO PARA UN INCIDENTE ABIERTO DE MOTIVO DESCUADRE. Un NEGATIVO cuadra con su ledger (recalcular no
 * cambiaría nada): se arregla con un ajuste positivo normal. Un SIN_CUENTA no tiene saldo que recalcular.
 *
 * TODO EN UNA TRANSACCIÓN, con el orden de los escritores:
 *  1. la fila de la cuenta FOR UPDATE, como PRIMERA sentencia (su id se lee antes, fuera: un incidente
 *     no cambia de cuenta). Un escritor a medias termina antes; uno que llega después espera;
 *  2. el incidente, releído: sigue abierto y es un DESCUADRE;
 *  3. la suma del ledger de ESE saldo, releída, y el saldo puesto a esa suma;
 *  4. el `AuditLog` (quién, qué cuenta, qué saldo, antes, después y el motivo);
 *  5. la cuenta revisada con el MISMO núcleo que la reconciliación (`revisarCuentaEnTx`): el incidente
 *     se cierra aquí mismo y la retirada se desbloquea al confirmar. Si quedara otro problema en la
 *     cuenta (otro saldo descuadrado, un negativo), sigue o se abre como en la pasada diaria.
 */
import "server-only";

import {
  RECALCULO_MOTIVO_MAX,
  RECALCULO_MOTIVO_MIN,
  type CuentaDescuadre,
  type SaldoDescuadre,
} from "@/config/constants";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { Db } from "@/server/db/types";

import { LEDGER_TX_OPTIONS } from "./ledger";
import {
  avisarNuevos,
  dondeViveElSaldo,
  revisarCuentaEnTx,
  sumaDelLedger,
} from "./reconciliacion-saldos";

/** Lo que el saldo puede guardar (`Int` de MariaDB). Una suma fuera de aquí no se escribe. */
const INT_MIN = -2_147_483_648;
const INT_MAX = 2_147_483_647;

export type RechazoRecalculo =
  /** El motivo del admin falta, o es demasiado corto o largo. */
  | "MOTIVO_NO_VALIDO"
  | "INCIDENTE_NO_EXISTE"
  /** Ya se resolvió (otra pasada, otro admin, un doble clic). */
  | "YA_RESUELTO"
  /** NEGATIVO, MONEDA o SIN_CUENTA: recalcular no es lo que lo arregla. */
  | "NO_ES_UN_DESCUADRE"
  | "CUENTA_NO_EXISTE"
  | "SUMA_FUERA_DE_RANGO";

export type ResultadoRecalculo =
  | {
      ok: true;
      saldo: SaldoDescuadre;
      antes: number;
      despues: number;
      /** ¿El incidente quedó cerrado? (sí, salvo que en el mismo instante volviera a descuadrarse). */
      cerrado: boolean;
    }
  | { ok: false; rechazo: RechazoRecalculo };

/** Un rechazo dentro de la transacción: se LANZA para que no quede nada escrito a medias. */
class RechazoDentro extends Error {
  constructor(readonly rechazo: RechazoRecalculo) {
    super(rechazo);
    this.name = "RechazoRecalculo";
  }
}

const id = (nombre: string) => Prisma.raw(`\`${nombre}\``);

/** Bloquea la fila de la cuenta (primera sentencia) y devuelve el saldo que guarda, o `null`. */
async function bloquearYLeer(
  tx: Db,
  tipoCuenta: CuentaDescuadre,
  cuentaId: string,
  saldo: SaldoDescuadre,
): Promise<number | null> {
  const s = dondeViveElSaldo(saldo);
  if (s.tipoCuenta !== tipoCuenta) throw new RechazoDentro("NO_ES_UN_DESCUADRE");
  const filas = await tx.$queryRaw<Array<{ valor: number | bigint }>>(
    Prisma.sql`SELECT ${id(s.columna)} AS valor FROM ${id(s.tabla)} WHERE \`id\` = ${cuentaId} FOR UPDATE`,
  );
  return filas[0] ? Number(filas[0].valor) : null;
}

export async function recalcularSaldoDesdeLedger(
  db: PrismaClient,
  entrada: {
    adminId: string;
    incidenteId: string;
    motivo: string;
    ahora: Date;
    /** A quién avisar si el recálculo deja abierto un incidente NUEVO (p. ej. un saldo negativo). */
    adminEmail?: string;
    log?: (m: string) => void;
  },
): Promise<ResultadoRecalculo> {
  const motivo = entrada.motivo.trim();
  if (motivo.length < RECALCULO_MOTIVO_MIN || motivo.length > RECALCULO_MOTIVO_MAX) {
    return { ok: false, rechazo: "MOTIVO_NO_VALIDO" };
  }

  // De quién es, ANTES de la transacción: hace falta para bloquear su fila lo primero.
  const incidente = await db.descuadreSaldo.findUnique({
    where: { id: entrada.incidenteId },
    select: { tipoCuenta: true, cuentaId: true, saldo: true },
  });
  if (!incidente) return { ok: false, rechazo: "INCIDENTE_NO_EXISTE" };
  const tipoCuenta = incidente.tipoCuenta as CuentaDescuadre;
  const saldo = incidente.saldo as SaldoDescuadre;
  const { cuentaId } = incidente;

  try {
    return await db.$transaction(async (tx) => {
      // 1. La cuenta, bloqueada.
      const antes = await bloquearYLeer(tx, tipoCuenta, cuentaId, saldo);
      if (antes === null) throw new RechazoDentro("CUENTA_NO_EXISTE");

      // 2. El incidente, releído con la cuenta ya bloqueada.
      const ahora = await tx.descuadreSaldo.findUnique({
        where: { id: entrada.incidenteId },
        select: { motivo: true, resueltoEn: true },
      });
      if (!ahora) throw new RechazoDentro("INCIDENTE_NO_EXISTE");
      if (ahora.resueltoEn !== null) throw new RechazoDentro("YA_RESUELTO");
      if (ahora.motivo !== "DESCUADRE") throw new RechazoDentro("NO_ES_UN_DESCUADRE");

      // 3. La suma del ledger, y el saldo puesto a ella.
      const suma = await sumaDelLedger(tx, saldo, cuentaId);
      if (suma < BigInt(INT_MIN) || suma > BigInt(INT_MAX)) {
        throw new RechazoDentro("SUMA_FUERA_DE_RANGO");
      }
      const despues = Number(suma);
      const s = dondeViveElSaldo(saldo);
      await tx.$executeRaw(
        Prisma.sql`UPDATE ${id(s.tabla)} SET ${id(s.columna)} = ${despues} WHERE \`id\` = ${cuentaId}`,
      );

      // 4. La traza.
      await tx.auditLog.create({
        data: {
          actorId: entrada.adminId,
          action: "SALDO_RECALCULADO",
          targetType: tipoCuenta === "USER" ? "USER" : "EMPRESA",
          targetId: cuentaId,
          metadata: { incidenteId: entrada.incidenteId, saldo, antes, despues, motivo },
        },
      });

      // 5. La cuenta, revisada como en la pasada diaria: el incidente se cierra aquí.
      const cambios = await revisarCuentaEnTx(tx, tipoCuenta, cuentaId, entrada.ahora);
      await avisarNuevos(tx, cambios.abiertos, entrada.adminEmail, entrada.log);
      const sigueAbierto = await tx.descuadreSaldo.findFirst({
        where: { id: entrada.incidenteId, resueltoEn: null },
        select: { id: true },
      });

      return { ok: true as const, saldo, antes, despues, cerrado: sigueAbierto === null };
    }, LEDGER_TX_OPTIONS);
  } catch (e) {
    if (e instanceof RechazoDentro) return { ok: false, rechazo: e.rechazo };
    throw e;
  }
}
