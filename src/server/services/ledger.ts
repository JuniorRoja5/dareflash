/**
 * Servicio de LEDGER: el primitivo de dinero/puntos/boosts del que dependen las
 * Fases 4, 6 y 7. Es puro y autocontenido.
 *
 * GARANTIAS (documento de arquitectura, seccion 6):
 *  - Ledgers de SOLO-INSERCION: una fila por movimiento.
 *  - El saldo denormalizado del User se ajusta en la MISMA transaccion que la
 *    insercion del movimiento, bloqueando la fila del User con SELECT ... FOR UPDATE.
 *  - `idempotencyKey` UNICA: una operacion no se aplica dos veces.
 *  - Dinero en enteros (centimos).
 *
 * ┌─ REGLA DE ORDEN DE BLOQUEO (no romper) ────────────────────────────────────┐
 * │ SIEMPRE se bloquea PRIMERO la fila del User (FOR UPDATE), en TODAS las       │
 * │ operaciones y en el MISMO orden. Los interbloqueos (deadlocks) aparecen      │
 * │ cuando dos transacciones toman los mismos bloqueos en orden distinto; son de │
 * │ los errores mas dificiles de reproducir. Como los tres saldos viven en la    │
 * │ fila del User, un unico bloqueo (el del User, siempre el primero) los cubre.  │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * Este modulo NO importa el singleton `server-only`: recibe el `PrismaClient` por
 * parametro (inyeccion de dependencia). Asi es testeable desde Node/Vitest y
 * reutilizable desde los jobs.
 */
import { Prisma } from "@/generated/prisma/client";
import type { PrismaClient } from "@/generated/prisma/client";
import { nivelAlcanzado } from "@/lib/niveles";
import { avisoSubisteNivel } from "@/lib/notificaciones";

import { emitirAviso } from "./notificaciones";

/**
 * Opciones de la transaccion interactiva. EXPLICITAS a proposito: bajo contencion,
 * los valores por defecto de Prisma cortan transacciones legitimas y provocan
 * fallos intermitentes en produccion que no se reproducen en local.
 *  - maxWait: cuanto esperar para OBTENER una conexion/empezar la transaccion.
 *  - timeout: cuanto puede DURAR la transaccion una vez empezada.
 */
export const LEDGER_TX_OPTIONS = {
  maxWait: 5_000,
  timeout: 15_000,
} as const;

export type LedgerErrorCode = "USER_NOT_FOUND" | "INSUFFICIENT_BALANCE";

export class LedgerError extends Error {
  constructor(
    public readonly code: LedgerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

/** Columnas de saldo denormalizado en la fila del User. */
type BalanceColumn = "pointsBalance" | "walletBalanceCents" | "boostBalance";

export interface LedgerResult {
  /** true si se aplico ahora; false si la idempotencyKey ya existia (no-op). */
  applied: boolean;
  /** Saldo resultante de esa columna tras la operacion. */
  balance: number;
}

/**
 * Semillas de test (NO usar en produccion): permiten ensanchar la ventana de carrera
 * y forzar fallos para verificar que los tests tienen dientes. Por defecto, inertes.
 */
export interface LedgerTestSeams {
  /** Pausa (ms) entre la lectura bloqueada y la escritura del saldo. */
  holdMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface CoreParams {
  userId: string;
  balanceColumn: BalanceColumn;
  delta: number;
  allowNegative: boolean;
  /** Comprueba si la idempotencyKey ya existe en la tabla del movimiento. */
  idempotencyExists: (tx: Prisma.TransactionClient) => Promise<boolean>;
  /** Inserta la fila del movimiento en su tabla. */
  insertMovement: (tx: Prisma.TransactionClient) => Promise<void>;
  /**
   * Efecto EXTRA del movimiento, en la MISMA transaccion y con el User aun bloqueado: recibe el saldo
   * de antes y el de despues, exactos. Solo corre si el movimiento se aplico de verdad (no en el no-op
   * de idempotencia). Hoy lo usan los puntos para el aviso de nivel.
   */
  trasAplicar?: (tx: Prisma.TransactionClient, antes: number, despues: number) => Promise<void>;
  /**
   * COMPROBACION PREVIA, en la MISMA transaccion y con el User YA BLOQUEADO, antes de tocar el saldo
   * (y despues de la idempotencia: un reenvio no la repite). Recibe el saldo actual. Si LANZA, la
   * transaccion se deshace y no se debita nada. La usa la RETIRADA (PV4) para decidir la identidad y el
   * titular del metodo con el cerrojo puesto: entre la comprobacion y el debito no cabe nada.
   */
  antesDeAplicar?: (tx: Prisma.TransactionClient, saldo: number) => Promise<void>;
}

/**
 * Nucleo comun: bloquea el User, comprueba idempotencia, valida el saldo, inserta
 * el movimiento y escribe el saldo, TODO en una transaccion.
 */
function applyLedgerCore(
  db: PrismaClient,
  params: CoreParams,
  seams: LedgerTestSeams = {},
): Promise<LedgerResult> {
  return db.$transaction((tx) => applyLedgerCoreEnTx(tx, params, seams), LEDGER_TX_OPTIONS);
}

/**
 * EL MISMO NUCLEO, DENTRO DE UNA TRANSACCION QUE YA ESTA ABIERTA (PBC). Prisma no anida transacciones
 * interactivas: quien necesita mover un saldo DENTRO de la suya (el borrado de cuenta, que deja los
 * tres saldos a 0 con el User bloqueado y todo lo demás en la misma transacción) no puede llamar a
 * `applyPoints` —abriría otra conexión, que esperaría al cerrojo que la primera ya tiene—. Es el
 * cuerpo de `applyLedgerCore` tal cual: bloquear el User PRIMERO sigue siendo su primera sentencia
 * (si el llamante ya lo bloqueó, volver a pedirlo no espera: el cerrojo es suyo).
 */
async function applyLedgerCoreEnTx(
  tx: Prisma.TransactionClient,
  params: CoreParams,
  seams: LedgerTestSeams = {},
): Promise<LedgerResult> {
  const { userId, balanceColumn, delta, allowNegative, idempotencyExists, insertMovement } = params;
  const col = Prisma.raw(`\`${balanceColumn}\``);

  // 1) BLOQUEO: la fila del User, SIEMPRE lo primero (ver regla de orden).
  //    FOR UPDATE serializa a los concurrentes sobre este usuario y devuelve el
  //    saldo actual ya bloqueado.
  const locked = await tx.$queryRaw<Array<{ balance: number | bigint }>>(
    Prisma.sql`SELECT ${col} AS balance FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`,
  );
  if (locked.length === 0 || locked[0] === undefined) {
    throw new LedgerError("USER_NOT_FOUND", `Usuario ${userId} no existe.`);
  }
  const current = Number(locked[0].balance);

  // 2) IDEMPOTENCIA (despues del bloqueo): si ya se aplico, no-op.
  if (await idempotencyExists(tx)) {
    return { applied: false, balance: current };
  }

  // 2b) COMPROBACION PREVIA del llamante (si la hay), con el User bloqueado. Si lanza, nada se escribe.
  if (params.antesDeAplicar) await params.antesDeAplicar(tx, current);

  // (semilla de test) ensancha la ventana lectura->escritura.
  if (seams.holdMs) await sleep(seams.holdMs);

  // 3) VALIDACION de saldo.
  const next = current + delta;
  if (!allowNegative && next < 0) {
    throw new LedgerError(
      "INSUFFICIENT_BALANCE",
      `Saldo insuficiente para ${userId}: ${current} + (${delta}) < 0.`,
    );
  }

  // 4) INSERCION del movimiento (solo-insercion).
  await insertMovement(tx);

  // 5) ESCRITURA del saldo (valor absoluto calculado). Se escribe el valor
  //    computado, no un INCREMENT: por eso el FOR UPDATE es imprescindible; sin el,
  //    dos operaciones concurrentes perderian actualizaciones.
  await tx.$executeRaw(Prisma.sql`UPDATE \`User\` SET ${col} = ${next} WHERE \`id\` = ${userId}`);

  // 6) Efecto extra del movimiento (si lo hay), con el saldo de antes y el de despues EXACTOS.
  if (params.trasAplicar) await params.trasAplicar(tx, current, next);

  return { applied: true, balance: next };
}

// ============================================================================
// Operaciones publicas
// ============================================================================

export interface PointsInput {
  userId: string;
  delta: number; // +/- puntos
  reason: string; // union en constants (WIN_CHALLENGE, INVITE_FRIEND...)
  refType?: string;
  refId?: string;
  idempotencyKey: string;
  /** id explicito del movimiento (opcional; util para operaciones deterministas). */
  movementId?: string;
  /** El POR QUE, cuando lo escribe una persona (ajuste manual del admin). Queda en la fila: es la traza. */
  nota?: string;
}

export function applyPoints(
  db: PrismaClient,
  input: PointsInput,
  seams?: LedgerTestSeams,
): Promise<LedgerResult> {
  return applyLedgerCore(db, paramsPuntos(input), seams);
}

/**
 * `applyPoints` dentro de una transacción ya abierta (ver `applyLedgerCoreEnTx`).
 *
 * CONFÍA EN QUIEN LA LLAMA: la transacción tiene que haber bloqueado YA la fila del `User`
 * (`SELECT … FOR UPDATE`) antes de llamarla, y antes que cualquier otra fila (el orden de cerrojos fijo).
 * Por eso solo la pueden importar los ficheros de una lista CERRADA, cada uno con su porqué
 * (`tests/ledger-entx-censo`): hoy, `baja-cuenta.ts`. Una nueva entra en esa lista, no por un import suelto.
 */
export function applyPointsEnTx(
  tx: Prisma.TransactionClient,
  input: PointsInput,
): Promise<LedgerResult> {
  return applyLedgerCoreEnTx(tx, paramsPuntos(input));
}

function paramsPuntos(input: PointsInput): CoreParams {
  return {
    userId: input.userId,
    balanceColumn: "pointsBalance",
    delta: input.delta,
    allowNegative: false, // los puntos nunca son negativos
    idempotencyExists: async (tx) =>
      (await tx.pointsLedger.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true },
      })) !== null,
    insertMovement: (tx) =>
      tx.pointsLedger
        .create({
          data: {
            ...(input.movementId ? { id: input.movementId } : {}),
            userId: input.userId,
            delta: input.delta,
            reason: input.reason,
            refType: input.refType ?? null,
            refId: input.refId ?? null,
            idempotencyKey: input.idempotencyKey,
            nota: input.nota ?? null,
          },
        })
        .then(() => undefined),
    // AVISO DE NIVEL. Va AQUI, en el primitivo y dentro de su transaccion, por dos razones:
    //  - es el UNICO sitio donde "antes" y "despues" son exactos: el saldo esta bloqueado con FOR
    //    UPDATE, asi que ningun otro otorgamiento concurrente puede colarse entre los dos numeros;
    //  - asi TODA via de puntos (cierre, hito de videos, las que vengan) avisa igual, sin que cada
    //    una tenga que acordarse.
    // Se emite al CRUZAR un umbral, no en cada otorgamiento (`nivelAlcanzado`), y la clave es el
    // nivel: llegar a Challenger avisa una vez en la vida. Si el aviso fallara, revierte con los
    // puntos y el llamante reintenta: nunca queda un nivel sin avisar ni un aviso sin sus puntos.
    trasAplicar: async (tx, antes, despues) => {
      const nivel = nivelAlcanzado(antes, despues);
      if (nivel) await emitirAviso(tx, input.userId, avisoSubisteNivel(nivel.clave));
    },
  };
}

export interface WalletInput {
  userId: string;
  amountCents: number; // +/- centimos
  currency: string;
  entryType: string; // CREDIT | DEBIT (union en constants)
  status?: string; // por defecto COMPLETED
  refType?: string;
  refId?: string;
  idempotencyKey: string;
  movementId?: string;
  /** Permitir saldo negativo (p.ej. ajustes administrativos). Por defecto no. */
  allowNegative?: boolean;
  /**
   * Efecto EXTRA en la MISMA transaccion y con el User AUN BLOQUEADO. Lo usa la SOLICITUD DE
   * RETIRADA para insertar su fila: el debito y la retirada tienen que ir juntos o ninguno de los
   * dos. Sin esto, un fallo entre medias deja una de dos ruinas — dinero debitado sin retirada que
   * lo explique (el usuario pierde el saldo), o una retirada que nadie pago (se paga dos veces).
   *
   * SI LANZA, LA TRANSACCION ENTERA SE DESHACE: no se debita nada.
   */
  trasAplicar?: (tx: Prisma.TransactionClient, antes: number, despues: number) => Promise<void>;
  /** Ver `CoreParams.antesDeAplicar`: comprueba con el User bloqueado; si lanza, no se debita nada. */
  antesDeAplicar?: (tx: Prisma.TransactionClient, saldo: number) => Promise<void>;
}

export function applyWallet(
  db: PrismaClient,
  input: WalletInput,
  seams?: LedgerTestSeams,
): Promise<LedgerResult> {
  return applyLedgerCore(db, paramsWallet(input), seams);
}

/**
 * `applyWallet` dentro de una transacción ya abierta (ver `applyLedgerCoreEnTx`).
 *
 * CONFÍA EN QUIEN LA LLAMA: la transacción tiene que haber bloqueado YA la fila del `User`
 * (`SELECT … FOR UPDATE`) antes de llamarla, y antes que cualquier otra fila (el orden de cerrojos fijo).
 * Por eso solo la pueden importar los ficheros de una lista CERRADA, cada uno con su porqué
 * (`tests/ledger-entx-censo`): hoy, `baja-cuenta.ts`. Una nueva entra en esa lista, no por un import suelto.
 */
export function applyWalletEnTx(
  tx: Prisma.TransactionClient,
  input: WalletInput,
): Promise<LedgerResult> {
  return applyLedgerCoreEnTx(tx, paramsWallet(input));
}

function paramsWallet(input: WalletInput): CoreParams {
  return {
    userId: input.userId,
    balanceColumn: "walletBalanceCents",
    ...(input.antesDeAplicar ? { antesDeAplicar: input.antesDeAplicar } : {}),
    delta: input.amountCents,
    allowNegative: input.allowNegative ?? false,
    idempotencyExists: async (tx) =>
      (await tx.walletLedger.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true },
      })) !== null,
    insertMovement: (tx) =>
      tx.walletLedger
        .create({
          data: {
            ...(input.movementId ? { id: input.movementId } : {}),
            userId: input.userId,
            amountCents: input.amountCents,
            currency: input.currency,
            entryType: input.entryType,
            ...(input.status ? { status: input.status } : {}),
            refType: input.refType ?? null,
            refId: input.refId ?? null,
            idempotencyKey: input.idempotencyKey,
          },
        })
        .then(() => undefined),
    // Pasa TAL CUAL al núcleo: corre con el User bloqueado y dentro de la misma transacción.
    ...(input.trasAplicar ? { trasAplicar: input.trasAplicar } : {}),
  };
}

export interface BoostCreditsInput {
  userId: string;
  delta: number; // +N al obtener, -1 al activar
  reason: string; // PURCHASE | VIP_WEEKLY | ACTIVATION | REFUND | ADMIN_ADJUST
  amountCents?: number; // solo en compras
  currency?: string; // solo en compras
  refType?: string;
  refId?: string;
  idempotencyKey: string;
  movementId?: string;
  /** El POR QUE, cuando lo escribe una persona (ajuste manual del admin). Queda en la fila: es la traza. */
  nota?: string;
  /**
   * Efecto EXTRA en la MISMA transaccion y con el User AUN BLOQUEADO. Lo usa la activacion para
   * contar las apariciones del dia e insertar la `BoostActivation`: ese conteo solo vale algo bajo
   * este bloqueo (si no, dos activaciones simultaneas veen el mismo numero y cuelan una 4a), y el
   * insert tiene que ir con el debito o ninguno de los dos.
   *
   * SI LANZA, LA TRANSACCION ENTERA SE DESHACE: el boost no se gasta. Es la via por la que el
   * limite diario rechaza sin dejar rastro.
   */
  trasAplicar?: (tx: Prisma.TransactionClient, antes: number, despues: number) => Promise<void>;
}

export function applyBoostCredits(
  db: PrismaClient,
  input: BoostCreditsInput,
  seams?: LedgerTestSeams,
): Promise<LedgerResult> {
  return applyLedgerCore(db, paramsBoost(input), seams);
}

/**
 * `applyBoostCredits` dentro de una transacción ya abierta (ver `applyLedgerCoreEnTx`).
 *
 * CONFÍA EN QUIEN LA LLAMA: la transacción tiene que haber bloqueado YA la fila del `User`
 * (`SELECT … FOR UPDATE`) antes de llamarla, y antes que cualquier otra fila (el orden de cerrojos fijo).
 * Por eso solo la pueden importar los ficheros de una lista CERRADA, cada uno con su porqué
 * (`tests/ledger-entx-censo`): hoy, `baja-cuenta.ts`. Una nueva entra en esa lista, no por un import suelto.
 */
export function applyBoostCreditsEnTx(
  tx: Prisma.TransactionClient,
  input: BoostCreditsInput,
): Promise<LedgerResult> {
  return applyLedgerCoreEnTx(tx, paramsBoost(input));
}

function paramsBoost(input: BoostCreditsInput): CoreParams {
  return {
    userId: input.userId,
    balanceColumn: "boostBalance",
    delta: input.delta,
    allowNegative: false, // no se puede gastar mas boosts de los que se tienen
    idempotencyExists: async (tx) =>
      (await tx.boostLedger.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true },
      })) !== null,
    insertMovement: (tx) =>
      tx.boostLedger
        .create({
          data: {
            ...(input.movementId ? { id: input.movementId } : {}),
            userId: input.userId,
            delta: input.delta,
            reason: input.reason,
            amountCents: input.amountCents ?? null,
            currency: input.currency ?? null,
            refType: input.refType ?? null,
            refId: input.refId ?? null,
            idempotencyKey: input.idempotencyKey,
            nota: input.nota ?? null,
          },
        })
        .then(() => undefined),
    // Pasa TAL CUAL al núcleo: corre con el User bloqueado y dentro de la misma transacción.
    ...(input.trasAplicar ? { trasAplicar: input.trasAplicar } : {}),
  };
}
