/**
 * LA RECONCILIACIÓN DE SALDOS (PRC): cada saldo contra su ledger, una vez al día (job `LEDGER_RECONCILE`,
 * a las 02:30 UTC, antes de la copia de las 03:15).
 *
 * ┌─ SOLO LEE. NUNCA ARREGLA UN SALDO ────────────────────────────────────────────────────────────┐
 * │ Ni un UPDATE de `User` o de `Empresa`, ni una fila en un ledger. Un saldo que no cuadra no se   │
 * │ sabe cuál de los dos lados miente: «corregirlo» aquí sería elegir a ciegas cuál borrar, y hacerlo │
 * │ sin que nadie lo mire. Lo que hace es APUNTARLO (`DescuadreSaldo`), AVISAR al equipo una vez por │
 * │ incidente y, mientras esté abierto, BLOQUEAR las retiradas de esa persona (`solicitarRetirada`). │
 * │ Lo vigila `tests/reconciliacion-saldos`: este módulo no escribe en `User`, `Empresa` ni en los   │
 * │ ledgers, no llama a sus primitivos y no importa nada fuera de su lista.                          │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LO QUE MIRA:
 *  1-4. `User.pointsBalance`, `walletBalanceCents` y `boostBalance`, y `Empresa.creditosSaldo`, contra la
 *       suma de su ledger (DESCUADRE).
 *  5.   El monedero: una sola moneda por persona, y de `MONEDAS_PREMIO` (MONEDA). Hoy el CHECK
 *       `WalletLedger_currency_catalogo` ya solo deja USD: esto es la segunda red, para el día que el
 *       catálogo crezca.
 *  6.   Ninguno de los cuatro saldos puede ser negativo por diseño (NEGATIVO): sus primitivos lo rechazan
 *       y nadie llama a `applyWallet` con `allowNegative`.
 *  7.   Filas de un ledger cuya cuenta NO EXISTE (SIN_CUENTA). Una cuenta borrada (`deletedAt`) existe.
 *       `CreditoLedger` tiene FK a `Empresa` y no puede tenerlas; se mira igual, por si alguien la quita.
 *
 * ┌─ SIN FALSOS POSITIVOS: UNA PASADA CON INSTANTÁNEA, Y CADA HALLAZGO CONFIRMADO A SOLAS ──────────┐
 * │ 1. LA PASADA: todas las consultas en UNA transacción REPEATABLE READ, así que todas leen la MISMA │
 * │    instantánea (InnoDB la fija en la primera lectura). Agregan con GROUP BY y devuelven solo las  │
 * │    cuentas sospechosas: lo que viaja es lo raro, no la tabla.                                     │
 * │ 2. LA CONFIRMACIÓN, cuenta por cuenta, en su PROPIA transacción y con el MISMO orden de cerrojos  │
 * │    que los escritores: primero la fila del `User` (o de la `Empresa`) FOR UPDATE, como PRIMERA    │
 * │    sentencia. Un escritor a medias tiene esa fila; la confirmación lo espera, y como la           │
 * │    instantánea se toma después de esperar, relee saldo y suma ya con su movimiento confirmado.    │
 * │    Solo lo que sigue mal ahí es un incidente.                                                    │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EL CIERRE TAMBIÉN SE CONFIRMA: cada cuenta con un incidente abierto se vuelve a mirar igual (bloqueada),
 * y lo que ya cuadra se RESUELVE. No hay otra forma de desbloquear: ni botón, ni a mano.
 */
import "server-only";

import {
  MONEDAS_PREMIO,
  RECONCILIACION_HORA_UTC,
  type CuentaDescuadre,
  type MotivoDescuadre,
  type SaldoDescuadre,
} from "@/config/constants";
import { MARCA } from "@/config/marca";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { Db } from "@/server/db/types";
import { correoAlEquipo } from "@/server/email/correo";
import { enqueueEmail } from "@/server/email/send";

const DIA_MS = 24 * 60 * 60 * 1000;

/** El tipo de job (la constante del catálogo, escrita una vez). */
export const TIPO_JOB_RECONCILIACION = "LEDGER_RECONCILE" as const;

/**
 * Correos de incidente por pasada. Un fallo SISTÉMICO (un escritor roto) descuadraría miles de cuentas a
 * la vez: mil correos no informan más que diez, y se comerían el cupo del SMTP. Pasado el tope, UN correo
 * más con cuántos quedan; el panel los lista todos.
 */
export const CORREOS_DESCUADRE_MAX = 10;

/** La transacción de la pasada: más larga que la de un ledger (lee tablas enteras), nunca eterna. */
const OPCIONES_PASADA = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  maxWait: 5_000,
  timeout: 120_000,
} as const;

/** La de confirmar UNA cuenta: unas pocas lecturas por índice con la fila bloqueada. */
const OPCIONES_CUENTA = { maxWait: 5_000, timeout: 15_000 } as const;

/** Un hallazgo: qué saldo de qué cuenta, por qué, y las cifras vistas. */
export interface Hallazgo {
  tipoCuenta: CuentaDescuadre;
  cuentaId: string;
  saldo: SaldoDescuadre;
  motivo: MotivoDescuadre;
  valorGuardado: bigint | null;
  sumaLedger: bigint | null;
  detalle: string | null;
}

/** La clave de un incidente ABIERTO (la UNIQUE de `DescuadreSaldo.claveAbierta`). */
export function claveDescuadre(
  h: Pick<Hallazgo, "motivo" | "saldo" | "tipoCuenta" | "cuentaId">,
): string {
  return `${h.motivo}:${h.saldo}:${h.tipoCuenta}:${h.cuentaId}`;
}

// ─── Las tablas, en un solo sitio ───────────────────────────────────────────────────────────────────

export interface SaldoDeCuenta {
  saldo: SaldoDescuadre;
  tipoCuenta: CuentaDescuadre;
  /** La tabla y la columna del saldo guardado. */
  tabla: "User" | "Empresa";
  columna: "pointsBalance" | "walletBalanceCents" | "boostBalance" | "creditosSaldo";
  /** El ledger, su columna de cuenta y la del importe. */
  ledger: "PointsLedger" | "WalletLedger" | "BoostLedger" | "CreditoLedger";
  cuenta: "userId" | "empresaId";
  importe: "delta" | "amountCents";
}

const SALDOS: readonly SaldoDeCuenta[] = [
  {
    saldo: "PUNTOS",
    tipoCuenta: "USER",
    tabla: "User",
    columna: "pointsBalance",
    ledger: "PointsLedger",
    cuenta: "userId",
    importe: "delta",
  },
  {
    saldo: "MONEDERO",
    tipoCuenta: "USER",
    tabla: "User",
    columna: "walletBalanceCents",
    ledger: "WalletLedger",
    cuenta: "userId",
    importe: "amountCents",
  },
  {
    saldo: "BOOST",
    tipoCuenta: "USER",
    tabla: "User",
    columna: "boostBalance",
    ledger: "BoostLedger",
    cuenta: "userId",
    importe: "delta",
  },
  {
    saldo: "CREDITOS",
    tipoCuenta: "EMPRESA",
    tabla: "Empresa",
    columna: "creditosSaldo",
    ledger: "CreditoLedger",
    cuenta: "empresaId",
    importe: "delta",
  },
];

const id = (nombre: string) => Prisma.raw(`\`${nombre}\``);

/** Dónde vive cada saldo: su tabla, su columna y su ledger. Fuente única (la usa también el recálculo). */
export function dondeViveElSaldo(saldo: SaldoDescuadre): Readonly<SaldoDeCuenta> {
  const s = SALDOS.find((x) => x.saldo === saldo);
  if (!s) throw new Error(`saldo desconocido: ${saldo}`);
  return s;
}

/** LA SUMA DEL LEDGER de un saldo de una cuenta, ahora (por índice). Solo lee. */
export async function sumaDelLedger(
  tx: Db,
  saldo: SaldoDescuadre,
  cuentaId: string,
): Promise<bigint> {
  const s = dondeViveElSaldo(saldo);
  const [fila] = await tx.$queryRaw<Array<{ suma: unknown }>>(
    Prisma.sql`SELECT COALESCE(CAST(SUM(${id(s.importe)}) AS SIGNED), 0) AS suma
                 FROM ${id(s.ledger)} WHERE ${id(s.cuenta)} = ${cuentaId}`,
  );
  return entero(fila?.suma);
}

/**
 * EL SALDO GUARDADO de una cuenta, ahora, SIN bloquear: lo que el panel enseña antes de confirmar.
 * `null` si la cuenta no existe. Quien va a escribir lee con `FOR UPDATE` (el recálculo), no con esto.
 */
export async function saldoGuardado(
  tx: Db,
  saldo: SaldoDescuadre,
  cuentaId: string,
): Promise<bigint | null> {
  const s = dondeViveElSaldo(saldo);
  const [fila] = await tx.$queryRaw<Array<{ valor: unknown }>>(
    Prisma.sql`SELECT ${id(s.columna)} AS valor FROM ${id(s.tabla)} WHERE \`id\` = ${cuentaId}`,
  );
  return fila ? entero(fila.valor) : null;
}

/** Un número de la BD (INT, BIGINT o DECIMAL según la consulta y el driver) como `bigint`. */
function entero(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  return BigInt(String(v ?? 0).split(".")[0] || "0");
}

/** Los hallazgos de un saldo a partir de lo guardado y la suma: descuadre, negativo, o los dos. */
function deSaldo(s: SaldoDeCuenta, cuentaId: string, guardado: bigint, suma: bigint): Hallazgo[] {
  const base = { tipoCuenta: s.tipoCuenta, cuentaId, saldo: s.saldo, detalle: null };
  const fuera: Hallazgo[] = [];
  if (guardado !== suma) {
    fuera.push({ ...base, motivo: "DESCUADRE", valorGuardado: guardado, sumaLedger: suma });
  }
  if (guardado < BigInt(0)) {
    fuera.push({ ...base, motivo: "NEGATIVO", valorGuardado: guardado, sumaLedger: suma });
  }
  return fuera;
}

/** La condición de moneda que no vale, en SQL: más de una, o una fuera de `MONEDAS_PREMIO`. */
const MONEDA_FUERA = Prisma.sql`COUNT(DISTINCT \`currency\`) > 1 OR SUM(\`currency\` COLLATE utf8mb4_bin NOT IN (${Prisma.join(
  [...MONEDAS_PREMIO],
)})) > 0`;

// ─── 1. LA PASADA ───────────────────────────────────────────────────────────────────────────────────

/**
 * Las cuentas SOSPECHOSAS, todas leídas en UNA instantánea. Devuelve hallazgos sin confirmar: el que
 * decide es `revisarCuenta`.
 */
export async function pasadaGeneral(db: PrismaClient): Promise<Hallazgo[]> {
  return db.$transaction(async (tx) => {
    const fuera: Hallazgo[] = [];

    for (const s of SALDOS) {
      // El ledger agregado UNA vez (derivada con GROUP BY) y unido a la tabla del saldo. Se devuelven
      // solo las cuentas cuyo saldo no es la suma, o es negativo.
      const filas = await tx.$queryRaw<
        Array<{ cuentaId: string; guardado: unknown; suma: unknown }>
      >(
        Prisma.sql`SELECT c.\`id\` AS cuentaId, c.${id(s.columna)} AS guardado,
                          COALESCE(l.suma, 0) AS suma
                     FROM ${id(s.tabla)} c
                     LEFT JOIN (SELECT ${id(s.cuenta)} AS cuenta,
                                       CAST(SUM(${id(s.importe)}) AS SIGNED) AS suma
                                  FROM ${id(s.ledger)} GROUP BY ${id(s.cuenta)}) l
                       ON l.cuenta = c.\`id\`
                    WHERE c.${id(s.columna)} <> COALESCE(l.suma, 0) OR c.${id(s.columna)} < 0`,
      );
      for (const f of filas)
        fuera.push(...deSaldo(s, f.cuentaId, entero(f.guardado), entero(f.suma)));

      // Filas del ledger cuya cuenta NO EXISTE.
      const huerfanas = await tx.$queryRaw<
        Array<{ cuentaId: string; filas: unknown; suma: unknown }>
      >(
        Prisma.sql`SELECT l.${id(s.cuenta)} AS cuentaId, COUNT(*) AS filas,
                          CAST(SUM(l.${id(s.importe)}) AS SIGNED) AS suma
                     FROM ${id(s.ledger)} l
                     LEFT JOIN ${id(s.tabla)} c ON c.\`id\` = l.${id(s.cuenta)}
                    WHERE c.\`id\` IS NULL
                    GROUP BY l.${id(s.cuenta)}`,
      );
      for (const f of huerfanas) {
        fuera.push({
          tipoCuenta: s.tipoCuenta,
          cuentaId: f.cuentaId,
          saldo: s.saldo,
          motivo: "SIN_CUENTA",
          valorGuardado: null,
          sumaLedger: entero(f.suma),
          detalle: `${entero(f.filas)} filas`,
        });
      }
    }

    // El monedero en una sola moneda, y de las del premio.
    const monedas = await tx.$queryRaw<Array<{ cuentaId: string; monedas: string }>>(
      Prisma.sql`SELECT \`userId\` AS cuentaId,
                        GROUP_CONCAT(DISTINCT \`currency\` ORDER BY \`currency\`) AS monedas
                   FROM \`WalletLedger\`
                  GROUP BY \`userId\`
                 HAVING ${MONEDA_FUERA}`,
    );
    for (const f of monedas) fuera.push(hallazgoMoneda(f.cuentaId, f.monedas));

    return fuera;
  }, OPCIONES_PASADA);
}

function hallazgoMoneda(cuentaId: string, monedas: string): Hallazgo {
  return {
    tipoCuenta: "USER",
    cuentaId,
    saldo: "MONEDERO",
    motivo: "MONEDA",
    valorGuardado: null,
    sumaLedger: null,
    detalle: monedas.slice(0, 191),
  };
}

// ─── 2. LA CONFIRMACIÓN (y el cierre), cuenta por cuenta ────────────────────────────────────────────

/**
 * Lo que hay AHORA en una cuenta, con su fila YA BLOQUEADA por quien llama. Mismas comprobaciones que la
 * pasada, por índice y para una sola cuenta.
 */
async function hallazgosDeCuenta(
  tx: Db,
  tipoCuenta: CuentaDescuadre,
  cuentaId: string,
  guardados: Record<string, unknown> | null,
): Promise<Hallazgo[]> {
  const fuera: Hallazgo[] = [];
  for (const s of SALDOS.filter((x) => x.tipoCuenta === tipoCuenta)) {
    const [agregado] = await tx.$queryRaw<Array<{ filas: unknown; suma: unknown }>>(
      Prisma.sql`SELECT COUNT(*) AS filas, COALESCE(CAST(SUM(${id(s.importe)}) AS SIGNED), 0) AS suma
                   FROM ${id(s.ledger)} WHERE ${id(s.cuenta)} = ${cuentaId}`,
    );
    const suma = entero(agregado?.suma);
    if (guardados) {
      fuera.push(...deSaldo(s, cuentaId, entero(guardados[s.columna]), suma));
    } else if (entero(agregado?.filas) > BigInt(0)) {
      fuera.push({
        tipoCuenta,
        cuentaId,
        saldo: s.saldo,
        motivo: "SIN_CUENTA",
        valorGuardado: null,
        sumaLedger: suma,
        detalle: `${entero(agregado?.filas)} filas`,
      });
    }
  }
  if (tipoCuenta === "USER") {
    const [m] = await tx.$queryRaw<Array<{ monedas: string }>>(
      Prisma.sql`SELECT GROUP_CONCAT(DISTINCT \`currency\` ORDER BY \`currency\`) AS monedas
                   FROM \`WalletLedger\` WHERE \`userId\` = ${cuentaId}
                 HAVING ${MONEDA_FUERA}`,
    );
    if (m) fuera.push(hallazgoMoneda(cuentaId, m.monedas));
  }
  return fuera;
}

/**
 * BLOQUEA la fila de la cuenta, como PRIMERA sentencia de la transacción (el orden de los escritores:
 * `ledger.ts` bloquea el `User`, `creditos.ts` la `Empresa`). Devuelve sus saldos, o `null` si no existe.
 */
async function bloquearCuenta(
  tx: Db,
  tipoCuenta: CuentaDescuadre,
  cuentaId: string,
): Promise<Record<string, unknown> | null> {
  const filas =
    tipoCuenta === "USER"
      ? await tx.$queryRaw<Array<Record<string, unknown>>>(
          Prisma.sql`SELECT \`pointsBalance\`, \`walletBalanceCents\`, \`boostBalance\`
                       FROM \`User\` WHERE \`id\` = ${cuentaId} FOR UPDATE`,
        )
      : await tx.$queryRaw<Array<Record<string, unknown>>>(
          Prisma.sql`SELECT \`creditosSaldo\` FROM \`Empresa\` WHERE \`id\` = ${cuentaId} FOR UPDATE`,
        );
  return filas[0] ?? null;
}

export interface CambiosCuenta {
  /** Incidentes ABIERTOS ahora (nuevos), con su id: para el correo. */
  abiertos: Array<{ id: string; hallazgo: Hallazgo }>;
  /** Incidentes que seguían abiertos y siguen igual. */
  siguen: number;
  /** Incidentes RESUELTOS ahora. */
  resueltos: number;
}

/**
 * CONFIRMA una cuenta: la bloquea, relee, abre lo que sigue mal y aún no estaba abierto, y resuelve lo que
 * estaba abierto y ya cuadra. Todo en UNA transacción, con la cuenta bloqueada: la retirada, que mira los
 * abiertos con el mismo cerrojo, ve o todo el cambio o nada.
 */
export async function revisarCuenta(
  db: PrismaClient,
  tipoCuenta: CuentaDescuadre,
  cuentaId: string,
  ahora: Date,
): Promise<CambiosCuenta> {
  return db.$transaction(
    (tx) => revisarCuentaEnTx(tx, tipoCuenta, cuentaId, ahora),
    OPCIONES_CUENTA,
  );
}

/**
 * EL NÚCLEO de `revisarCuenta`, dentro de una transacción ajena. Lo reutiliza el recálculo del saldo
 * (`regularizacion-saldo`), para que el incidente se cierre en la MISMA transacción que arregla el
 * saldo. Quien llama tiene que haber bloqueado ya la cuenta como su primera sentencia, o dejar que
 * esto sea lo primero que hace.
 */
export async function revisarCuentaEnTx(
  tx: Db,
  tipoCuenta: CuentaDescuadre,
  cuentaId: string,
  ahora: Date,
): Promise<CambiosCuenta> {
  {
    const guardados = await bloquearCuenta(tx, tipoCuenta, cuentaId);
    const vistos = await hallazgosDeCuenta(tx, tipoCuenta, cuentaId, guardados);

    const abiertosAntes = await tx.descuadreSaldo.findMany({
      where: { tipoCuenta, cuentaId, resueltoEn: null },
      select: { id: true, claveAbierta: true },
    });
    const yaAbiertos = new Set(abiertosAntes.map((a) => a.claveAbierta));
    const claveVista = new Set(vistos.map(claveDescuadre));

    const abiertos: CambiosCuenta["abiertos"] = [];
    for (const h of vistos) {
      const clave = claveDescuadre(h);
      if (yaAbiertos.has(clave)) continue;
      const fila = await tx.descuadreSaldo.create({
        data: {
          tipoCuenta: h.tipoCuenta,
          cuentaId: h.cuentaId,
          saldo: h.saldo,
          motivo: h.motivo,
          valorGuardado: h.valorGuardado,
          sumaLedger: h.sumaLedger,
          detalle: h.detalle,
          claveAbierta: clave,
          detectadoEn: ahora,
        },
        select: { id: true },
      });
      abiertos.push({ id: fila.id, hallazgo: h });
    }

    const aResolver = abiertosAntes.filter((a) => !claveVista.has(a.claveAbierta ?? ""));
    if (aResolver.length > 0) {
      await tx.descuadreSaldo.updateMany({
        where: { id: { in: aResolver.map((a) => a.id) }, resueltoEn: null },
        data: { resueltoEn: ahora, claveAbierta: null },
      });
    }

    return {
      abiertos,
      siguen: abiertosAntes.length - aResolver.length,
      resueltos: aResolver.length,
    };
  }
}

// ─── 3. EL AVISO ────────────────────────────────────────────────────────────────────────────────────

const NOMBRE_SALDO: Record<SaldoDescuadre, string> = {
  PUNTOS: "los puntos (User.pointsBalance / PointsLedger)",
  MONEDERO: "el monedero (User.walletBalanceCents / WalletLedger)",
  BOOST: "los Boost (User.boostBalance / BoostLedger)",
  CREDITOS: "los créditos de publicidad (Empresa.creditosSaldo / CreditoLedger)",
};

function queSeVio(h: Hallazgo): string {
  switch (h.motivo) {
    case "DESCUADRE":
      return `el saldo guardado es ${h.valorGuardado} y la suma de su ledger es ${h.sumaLedger}`;
    case "NEGATIVO":
      return `el saldo es negativo (${h.valorGuardado}), y no puede serlo`;
    case "MONEDA":
      return `el monedero tiene movimientos en ${h.detalle} (solo vale una moneda, de ${MONEDAS_PREMIO.join(", ")})`;
    case "SIN_CUENTA":
      return `hay ${h.detalle} en el ledger de una cuenta que no existe (suma ${h.sumaLedger})`;
  }
}

/** UN correo por incidente: la clave es el id de la fila, así que un reintento del job no lo repite. */
async function avisarIncidente(
  db: Db,
  incidente: { id: string; hallazgo: Hallazgo },
  adminEmail: string,
): Promise<void> {
  const h = incidente.hallazgo;
  const cuenta = h.tipoCuenta === "USER" ? "la persona" : "la empresa";
  await enqueueEmail(
    db,
    correoAlEquipo({
      to: adminEmail,
      subject: `${MARCA}: un saldo no cuadra con su ledger`,
      text:
        `La reconciliación diaria ha encontrado, y confirmado con la cuenta bloqueada, un problema en ` +
        `${NOMBRE_SALDO[h.saldo]} de ${cuenta} ${h.cuentaId}: ${queSeVio(h)}.\n\n` +
        (h.tipoCuenta === "USER" && h.motivo !== "SIN_CUENTA"
          ? "Mientras siga abierto, esa persona NO puede pedir retiradas.\n\n"
          : "") +
        "No se ha corregido nada: la reconciliación solo mira. El incidente está en el panel, en " +
        "Monedero › Descuadres, y se cierra solo cuando una reconciliación posterior vea ese saldo cuadrado.\n\n" +
        "Este aviso no se repite mientras el incidente siga abierto.",
    }),
    { idempotencyKey: `descuadre:${incidente.id}` },
  );
}

/**
 * LOS AVISOS de los incidentes recién abiertos: uno por incidente hasta el tope, y uno de resumen con el
 * resto. Los usan la reconciliación y el recálculo del saldo (que puede abrir uno, p. ej. un NEGATIVO).
 */
export async function avisarNuevos(
  db: Db,
  nuevos: CambiosCuenta["abiertos"],
  adminEmail: string | undefined,
  log?: (m: string) => void,
): Promise<void> {
  if (nuevos.length === 0) return;
  if (!adminEmail) {
    log?.(
      `[reconciliacion] *** ${nuevos.length} descuadre(s) nuevo(s) y sin ADMIN_EMAIL: nadie recibe el aviso.`,
    );
    return;
  }
  for (const n of nuevos.slice(0, CORREOS_DESCUADRE_MAX)) {
    await avisarIncidente(db, n, adminEmail);
  }
  const resto = nuevos.length - CORREOS_DESCUADRE_MAX;
  if (resto > 0) {
    await enqueueEmail(
      db,
      correoAlEquipo({
        to: adminEmail,
        subject: `${MARCA}: ${resto} saldos más no cuadran con su ledger`,
        text:
          `Además de los ${CORREOS_DESCUADRE_MAX} avisos anteriores, la reconciliación de hoy ha ` +
          `confirmado ${resto} descuadres más. Un número así suele ser un fallo de un escritor, no de ` +
          "una cuenta: están todos en el panel, en Monedero › Descuadres.",
      }),
      { idempotencyKey: `descuadre:resto:${nuevos[CORREOS_DESCUADRE_MAX]!.id}` },
    );
  }
}

// ─── 4. LA RECONCILIACIÓN ENTERA ────────────────────────────────────────────────────────────────────

export interface ResultadoReconciliacion {
  /** Cuentas sospechosas en la pasada (sin confirmar). */
  sospechosas: number;
  /** Incidentes abiertos en esta ejecución (confirmados). */
  abiertos: number;
  /** Incidentes que ya estaban abiertos y siguen. */
  siguen: number;
  /** Incidentes resueltos en esta ejecución. */
  resueltos: number;
}

export interface OpcionesReconciliacion {
  ahora: Date;
  adminEmail?: string;
  log?: (m: string) => void;
  /** Solo para los tests: corre entre la pasada y las confirmaciones. */
  trasPasada?: () => Promise<void>;
}

/**
 * LA RECONCILIACIÓN: la pasada, y luego cada cuenta sospechosa O con un incidente abierto, confirmada a
 * solas. Si una cuenta falla, sigue con las demás y LANZA al final (el job se reintenta: todo es
 * idempotente).
 */
export async function reconciliarSaldos(
  db: PrismaClient,
  o: OpcionesReconciliacion,
): Promise<ResultadoReconciliacion> {
  const sospechosos = await pasadaGeneral(db);
  if (o.trasPasada) await o.trasPasada();

  const abiertosAntes = await db.descuadreSaldo.findMany({
    where: { resueltoEn: null },
    select: { tipoCuenta: true, cuentaId: true },
  });
  const cuentas = new Map<string, { tipoCuenta: CuentaDescuadre; cuentaId: string }>();
  for (const c of [...sospechosos, ...abiertosAntes]) {
    const tipoCuenta = c.tipoCuenta as CuentaDescuadre;
    cuentas.set(`${tipoCuenta}:${c.cuentaId}`, { tipoCuenta, cuentaId: c.cuentaId });
  }

  const r: ResultadoReconciliacion = {
    sospechosas: new Set(sospechosos.map((h) => `${h.tipoCuenta}:${h.cuentaId}`)).size,
    abiertos: 0,
    siguen: 0,
    resueltos: 0,
  };
  const nuevos: CambiosCuenta["abiertos"] = [];
  let fallos = 0;
  for (const c of cuentas.values()) {
    try {
      const cambios = await revisarCuenta(db, c.tipoCuenta, c.cuentaId, o.ahora);
      nuevos.push(...cambios.abiertos);
      r.siguen += cambios.siguen;
      r.resueltos += cambios.resueltos;
    } catch (e) {
      fallos += 1;
      o.log?.(
        `[reconciliacion] no se pudo confirmar ${c.tipoCuenta} ${c.cuentaId} (${e instanceof Error ? e.name : "?"})`,
      );
    }
  }
  r.abiertos = nuevos.length;

  await avisarNuevos(db, nuevos, o.adminEmail, o.log);

  o.log?.(`[reconciliacion] ${JSON.stringify(r)}`);
  if (fallos > 0) throw new Error(`reconciliación: ${fallos} cuenta(s) sin confirmar`);
  return r;
}

// ─── 5. CUÁNDO ──────────────────────────────────────────────────────────────────────────────────────

function hoyALaHora(ahora: Date): Date {
  return new Date(
    Date.UTC(
      ahora.getUTCFullYear(),
      ahora.getUTCMonth(),
      ahora.getUTCDate(),
      RECONCILIACION_HORA_UTC.hora,
      RECONCILIACION_HORA_UTC.minuto,
    ),
  );
}

/** El DÍA (UTC, `YYYY-MM-DD`) de la última hora de reconciliación que ya ha pasado. */
export function diaDeReconciliacion(ahora: Date): string {
  const hoy = hoyALaHora(ahora);
  const ultima = hoy <= ahora ? hoy : new Date(hoy.getTime() - DIA_MS);
  return ultima.toISOString().slice(0, 10);
}

/** La próxima hora de reconciliación, estrictamente después de `ahora`. */
export function proximaReconciliacion(ahora: Date): Date {
  const hoy = hoyALaHora(ahora);
  return hoy > ahora ? hoy : new Date(hoy.getTime() + DIA_MS);
}

/**
 * EL DISPARADOR del worker: encola el `LEDGER_RECONCILE` del día con su clave. La UNIQUE decide: la
 * primera vez del día lo crea, las demás no hacen nada. Un worker caído a las 02:30 lo encola al volver.
 */
export async function encolarReconciliacion(
  db: PrismaClient,
  ahora: Date,
): Promise<{ dia: string; encolado: boolean }> {
  const dia = diaDeReconciliacion(ahora);
  try {
    await db.job.create({
      data: {
        type: TIPO_JOB_RECONCILIACION,
        payload: { dia },
        runAt: ahora,
        idempotencyKey: `ledger-reconcile:${dia}`,
      },
    });
    return { dia, encolado: true };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { dia, encolado: false };
    }
    throw e;
  }
}

/**
 * A MANO, sin esperar a las 02:30 (`scripts/reconciliar-ahora.ts`): encola un `LEDGER_RECONCILE` con una
 * clave propia de este instante. Corre por el MISMO camino que el diario (la cola, el mismo handler, el
 * mismo log del worker): nada de ejecutarla fuera del worker, donde se cruzaría con la del día.
 */
export async function encolarReconciliacionManual(db: PrismaClient, ahora: Date): Promise<string> {
  const clave = `ledger-reconcile:manual:${ahora.toISOString()}`;
  await db.job.create({
    data: {
      type: TIPO_JOB_RECONCILIACION,
      payload: { manual: ahora.toISOString() },
      runAt: ahora,
      idempotencyKey: clave,
    },
  });
  return clave;
}

// ─── 6. EL BLOQUEO DE LA RETIRADA ───────────────────────────────────────────────────────────────────

/**
 * ¿Tiene esta persona algún descuadre abierto? Lo llama `solicitarRetirada` DENTRO de su transacción,
 * con el `User` ya bloqueado (`antesDeAplicar`): el mismo cerrojo con el que se abre y se cierra un
 * incidente, así que no hay hueco entre mirar y debitar.
 */
export async function tieneDescuadreAbierto(tx: Db, userId: string): Promise<boolean> {
  const fila = await tx.descuadreSaldo.findFirst({
    where: { tipoCuenta: "USER", cuentaId: userId, resueltoEn: null },
    select: { id: true },
  });
  return fila !== null;
}
