/**
 * LOS DESCUADRES DE SALDO EN EL PANEL (PRC). SOLO LECTURA: ni se abren ni se cierran desde aquí. Los abre
 * y los cierra la reconciliación diaria, con la cuenta bloqueada (`reconciliacion-saldos`); el admin
 * arregla la cuenta y la siguiente pasada lo ve cuadrado. Un botón de «resolver» sería desbloquear la
 * retirada sin que nadie haya comprobado nada.
 *
 * Dos listas, cada una por KEYSET sobre su índice (nunca OFFSET):
 *  - ABIERTOS, del más antiguo al más nuevo (`[resueltoEn, detectadoEn, id]`, con `resueltoEn` NULL): el
 *    que más lleva esperando, primero.
 *  - RESUELTOS, del último resuelto hacia atrás (`[resueltoEn, id]`).
 */
import "server-only";

import type { CuentaDescuadre, MotivoDescuadre, SaldoDescuadre } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Db } from "@/server/db/types";

import { saldoGuardado, sumaDelLedger } from "./reconciliacion-saldos";

/** Filas por página. */
const LIMITE = 25;

export type EstadoDescuadres = "abiertos" | "resueltos";

export interface DescuadrePanel {
  id: string;
  tipoCuenta: CuentaDescuadre;
  cuentaId: string;
  /** @usuario o nombre de la empresa; `null` si la cuenta no existe (SIN_CUENTA). */
  nombre: string | null;
  saldo: SaldoDescuadre;
  motivo: MotivoDescuadre;
  valorGuardado: string | null;
  sumaLedger: string | null;
  detalle: string | null;
  detectadoEn: Date;
  resueltoEn: Date | null;
}

/** EL CONTADOR: los abiertos (mismo índice que la lista). */
export function contarDescuadresAbiertos(db: Db): Promise<number> {
  return db.descuadreSaldo.count({ where: { resueltoEn: null } });
}

/** Cursor `ms.id`. */
function leerCursor(raw: string | null | undefined): { ms: number; id: string } | null {
  const m = raw ? /^(\d{1,15})\.([A-Za-z0-9_-]{1,64})$/.exec(raw) : null;
  if (!m?.[1] || !m[2]) return null;
  const ms = Number(m[1]);
  return Number.isSafeInteger(ms) ? { ms, id: m[2] } : null;
}

export async function listarDescuadres(
  db: PrismaClient,
  opts: { estado: EstadoDescuadres; cursor?: string | null },
): Promise<{ items: DescuadrePanel[]; proximoCursor: string | null }> {
  const desde = leerCursor(opts.cursor);
  const abiertos = opts.estado === "abiertos";
  const filas = await db.descuadreSaldo.findMany({
    where: abiertos
      ? {
          resueltoEn: null,
          ...(desde
            ? {
                OR: [
                  { detectadoEn: { gt: new Date(desde.ms) } },
                  { detectadoEn: new Date(desde.ms), id: { gt: desde.id } },
                ],
              }
            : {}),
        }
      : desde
        ? {
            OR: [
              { resueltoEn: { lt: new Date(desde.ms) } },
              { resueltoEn: new Date(desde.ms), id: { lt: desde.id } },
            ],
          }
        : { resueltoEn: { not: null } },
    orderBy: abiertos
      ? [{ detectadoEn: "asc" }, { id: "asc" }]
      : [{ resueltoEn: "desc" }, { id: "desc" }],
    take: LIMITE + 1,
  });
  const hayMas = filas.length > LIMITE;
  const pagina = hayMas ? filas.slice(0, LIMITE) : filas;

  const idsUsuario = pagina.filter((f) => f.tipoCuenta === "USER").map((f) => f.cuentaId);
  const idsEmpresa = pagina.filter((f) => f.tipoCuenta === "EMPRESA").map((f) => f.cuentaId);
  const [usuarios, empresas] = await Promise.all([
    idsUsuario.length > 0
      ? db.user.findMany({
          where: { id: { in: [...new Set(idsUsuario)] } },
          select: { id: true, username: true },
        })
      : Promise.resolve([]),
    idsEmpresa.length > 0
      ? db.empresa.findMany({
          where: { id: { in: [...new Set(idsEmpresa)] } },
          select: { id: true, nombre: true },
        })
      : Promise.resolve([]),
  ]);
  const nombres = new Map<string, string>([
    ...usuarios.map((u): [string, string] => [`USER:${u.id}`, `@${u.username}`]),
    ...empresas.map((e): [string, string] => [`EMPRESA:${e.id}`, e.nombre]),
  ]);

  const items = pagina.map((f): DescuadrePanel => ({
    id: f.id,
    tipoCuenta: f.tipoCuenta as CuentaDescuadre,
    cuentaId: f.cuentaId,
    nombre: nombres.get(`${f.tipoCuenta}:${f.cuentaId}`) ?? null,
    saldo: f.saldo as SaldoDescuadre,
    motivo: f.motivo as MotivoDescuadre,
    valorGuardado: f.valorGuardado === null ? null : f.valorGuardado.toString(),
    sumaLedger: f.sumaLedger === null ? null : f.sumaLedger.toString(),
    detalle: f.detalle,
    detectadoEn: f.detectadoEn,
    resueltoEn: f.resueltoEn,
  }));
  const ultima = pagina[pagina.length - 1];
  const marca = ultima ? (abiertos ? ultima.detectadoEn : ultima.resueltoEn) : null;
  return {
    items,
    proximoCursor: hayMas && ultima && marca ? `${marca.getTime()}.${ultima.id}` : null,
  };
}

/**
 * LAS CIFRAS DE AHORA de cada descuadre abierto que se puede recalcular, para la confirmación del
 * panel: el saldo guardado y lo que suman sus movimientos. No son las del día que se detectó: el
 * saldo puede haberse movido desde entonces. El recálculo las vuelve a leer con la cuenta bloqueada;
 * esto es lo que se le enseña al admin antes de pulsar.
 */
export async function cifrasParaRecalcular(
  db: PrismaClient,
  items: readonly DescuadrePanel[],
): Promise<Map<string, { antes: number; despues: number }>> {
  const fuera = new Map<string, { antes: number; despues: number }>();
  for (const d of items) {
    if (d.resueltoEn !== null || d.motivo !== "DESCUADRE") continue;
    const antes = await saldoGuardado(db, d.saldo, d.cuentaId);
    if (antes === null) continue;
    fuera.set(d.id, {
      antes: Number(antes),
      despues: Number(await sumaDelLedger(db, d.saldo, d.cuentaId)),
    });
  }
  return fuera;
}
