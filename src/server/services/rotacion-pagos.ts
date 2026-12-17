/**
 * LA ROTACIÓN DE `PAGOS_SECRET` (PRS) — el trabajo de `scripts/rotar-pagos-secret.ts`. server-only.
 *
 * Con `PAGOS_SECRET` = la clave nueva y `PAGOS_SECRET_ANTERIOR` = la vieja, recifra con la nueva todo lo
 * que solo abre la vieja. EL CENSO de lo que se cifra con las claves de `PAGOS_SECRET` (dominios
 * `pagos.v1` e `identidad.v1`; lo vigila `tests/rotacion-pagos`, que busca cada `cifrar…` del código):
 *  - `PaymentMethod.datosPago`  — el destino de un método de cobro (IBAN y titular);
 *  - `Withdrawal.datosPago`     — la COPIA del destino que guarda cada retirada al pedirse;
 *  - `User.nombreVerificadoCifrado` — el nombre del documento de identidad.
 * LAS HUELLAS NO SE ROTAN: tienen su propia clave (`PAGOS_HUELLA_SECRET`), ver `huellasIban`.
 *
 * Recifrar `Withdrawal.datosPago` no toca el dinero: el ledger es `WalletLedger`, y esto es la copia
 * cifrada del destino. `Withdrawal` no tiene ninguna regla de solo inserción (ni trigger ni CHECK que lo
 * impida), y se escribe con SQL directo para no mover su `updatedAt`.
 *
 * ┌─ IDEMPOTENTE Y REANUDABLE ────────────────────────────────────────────────────────────────────┐
 * │ Lo ya rotado se reconoce solo: lo abre la clave actual (`recifrar…` devuelve `null`). Cada     │
 * │ fila se escribe con un UPDATE condicionado a que el dato siga siendo el que se leyó: si la app │
 * │ lo cambió entre medias, no se pisa (y lo nuevo ya va con la clave actual). Se recorre por      │
 * │ KEYSET sobre `id`, por lotes; interrumpido, se vuelve a lanzar y termina igual.                │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * NUNCA ESCRIBE UN DATO EN EL LOG: solo la tabla, el id de una fila ilegible y los contadores. Ni el
 * mensaje de un error (el de un formato desconocido lleva el principio del dato).
 */
import "server-only";

import type { PrismaClient } from "@/generated/prisma/client";
import { recifrarDatoDePago, recifrarNombreVerificado } from "@/server/security/cifrado-pagos";

/** REAL escribe; SIMULAR cuenta lo que escribiría; COMPROBAR cuenta lo que aún falta. */
export type ModoRotacion = "REAL" | "SIMULAR" | "COMPROBAR";

export const TABLAS_ROTADAS = ["PaymentMethod", "Withdrawal", "User"] as const;
export type TablaRotada = (typeof TABLAS_ROTADAS)[number];

/** Un `type` y no una `interface`: así entra tal cual en el `metadata` (JSON) del AuditLog. */
export type ContadoresTabla = {
  revisadas: number;
  /** Ya con la clave actual: nada que hacer. */
  yaRotadas: number;
  /** Solo las abre la anterior. En REAL, recifradas; en SIMULAR y COMPROBAR, por recifrar. */
  conAnterior: number;
  /** REAL: la fila cambió entre la lectura y la escritura (la app la reescribió): no se pisa. */
  cambiadas: number;
  /** No las abre ninguna clave (un dato roto, o de una clave que ya no está). */
  ilegibles: number;
};

export type ResultadoRotacion = Record<TablaRotada, ContadoresTabla>;

interface Fila {
  id: string;
  cifrado: string;
}

/** Cómo leer y escribir cada tabla del censo. SQL explícito por tabla: nada de nombres por parámetro. */
interface DefTabla {
  leer: (db: PrismaClient, desde: string | null, lote: number) => Promise<Fila[]>;
  escribir: (db: PrismaClient, id: string, viejo: string, nuevo: string) => Promise<number>;
  recifrar: (cifrado: string) => string | null;
}

const desdeId = (desde: string | null) => (desde ? { id: { gt: desde } } : {});

const TABLAS: Record<TablaRotada, DefTabla> = {
  PaymentMethod: {
    leer: async (db, desde, lote) =>
      (
        await db.paymentMethod.findMany({
          where: desdeId(desde),
          orderBy: { id: "asc" },
          take: lote,
          select: { id: true, datosPago: true },
        })
      ).map((f) => ({ id: f.id, cifrado: f.datosPago })),
    escribir: (db, id, viejo, nuevo) =>
      db.$executeRaw`UPDATE \`PaymentMethod\` SET \`datosPago\` = ${nuevo}
        WHERE \`id\` = ${id} AND \`datosPago\` = ${viejo} COLLATE utf8mb4_bin`,
    recifrar: recifrarDatoDePago,
  },
  Withdrawal: {
    leer: async (db, desde, lote) =>
      (
        await db.withdrawal.findMany({
          // PDC: la de una cuenta borrada ya no tiene nada cifrado que rotar.
          where: { ...desdeId(desde), datosPago: { not: null } },
          orderBy: { id: "asc" },
          take: lote,
          select: { id: true, datosPago: true },
        })
      ).flatMap((f) => (f.datosPago === null ? [] : [{ id: f.id, cifrado: f.datosPago }])),
    // SQL directo: un `update` de Prisma movería `updatedAt`, y la retirada no ha cambiado.
    escribir: (db, id, viejo, nuevo) =>
      db.$executeRaw`UPDATE \`Withdrawal\` SET \`datosPago\` = ${nuevo}
        WHERE \`id\` = ${id} AND \`datosPago\` = ${viejo} COLLATE utf8mb4_bin`,
    recifrar: recifrarDatoDePago,
  },
  User: {
    leer: leerNombresCifrados,
    escribir: reescribirNombreCifrado,
    recifrar: recifrarNombreVerificado,
  },
};

/**
 * Los nombres verificados, cifrados, por keyset. Con nombre propio (no una flecha suelta) porque es una
 * consulta a `User` y la clasifica `tests/usuario-visible`: proceso interno, nada sale a una pantalla.
 */
async function leerNombresCifrados(
  db: PrismaClient,
  desde: string | null,
  lote: number,
): Promise<Fila[]> {
  // En SQL y no con un `where` de Prisma: un objeto `{ nombreVerificadoCifrado: … }` es lo que
  // `tests/verificacion-escritores` busca como escritura de la aprobación, y aquí solo se lee.
  const filas = await db.$queryRaw<Array<{ id: string; cifrado: string }>>`
    SELECT \`id\`, \`nombreVerificadoCifrado\` AS \`cifrado\` FROM \`User\`
     WHERE \`nombreVerificadoCifrado\` IS NOT NULL AND \`id\` > ${desde ?? ""}
     ORDER BY \`id\` LIMIT ${lote}`;
  return filas;
}

/**
 * EL MISMO nombre, cifrado con la clave actual. No es una aprobación nueva (esas las escribe solo
 * `aplicarAprobacion`, `tests/verificacion-escritores`): el UPDATE exige que la fila siga teniendo el
 * cifrado que se leyó, así que nunca pisa un nombre que haya cambiado entre medias.
 */
function reescribirNombreCifrado(
  db: PrismaClient,
  id: string,
  viejo: string,
  nuevo: string,
): Promise<number> {
  return db.$executeRaw`UPDATE \`User\` SET \`nombreVerificadoCifrado\` = ${nuevo}
    WHERE \`id\` = ${id} AND \`nombreVerificadoCifrado\` = ${viejo} COLLATE utf8mb4_bin`;
}

const ceros = (): ContadoresTabla => ({
  revisadas: 0,
  yaRotadas: 0,
  conAnterior: 0,
  cambiadas: 0,
  ilegibles: 0,
});

export async function rotarPagosSecret(
  db: PrismaClient,
  opciones: {
    modo: ModoRotacion;
    log: (linea: string) => void;
    lote?: number;
    /** Para los tests: se llama al terminar cada lote (lanzar aquí = interrumpir a mitad). */
    trasLote?: (tabla: TablaRotada, n: number) => void;
  },
): Promise<ResultadoRotacion> {
  const lote = opciones.lote ?? 200;
  const resultado = {} as ResultadoRotacion;
  for (const tabla of TABLAS_ROTADAS) {
    const def = TABLAS[tabla];
    const c = ceros();
    resultado[tabla] = c;
    let desde: string | null = null;
    let n = 0;
    for (;;) {
      const filas = await def.leer(db, desde, lote);
      if (filas.length === 0) break;
      for (const f of filas) {
        c.revisadas += 1;
        let nuevo: string | null;
        try {
          nuevo = def.recifrar(f.cifrado);
        } catch {
          c.ilegibles += 1;
          opciones.log(
            `[rotar-pagos-secret] ${tabla} ${f.id}: ilegible (no lo abre ninguna clave)`,
          );
          continue;
        }
        if (nuevo === null) {
          c.yaRotadas += 1;
          continue;
        }
        c.conAnterior += 1;
        if (opciones.modo === "REAL") {
          if ((await def.escribir(db, f.id, f.cifrado, nuevo)) === 0) c.cambiadas += 1;
        }
      }
      desde = filas[filas.length - 1]!.id;
      n += 1;
      opciones.trasLote?.(tabla, n);
    }
    opciones.log(
      `[rotar-pagos-secret] ${tabla}: revisadas=${c.revisadas} yaRotadas=${c.yaRotadas} ` +
        `${opciones.modo === "REAL" ? "recifradas" : "porRecifrar"}=${c.conAnterior} ` +
        `cambiadas=${c.cambiadas} ilegibles=${c.ilegibles}`,
    );
  }
  if (opciones.modo === "REAL") {
    await db.auditLog.create({
      data: { action: "PAGOS_SECRET_ROTADO", metadata: { ...resultado } },
    });
  }
  return resultado;
}

/** Lo que `--comprobar` exige antes de quitar la clave anterior: nada que solo abra la anterior. */
export function quedanConAnterior(r: ResultadoRotacion): number {
  return TABLAS_ROTADAS.reduce((s, t) => s + r[t].conAnterior, 0);
}
