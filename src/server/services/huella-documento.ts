/**
 * «UNA PERSONA, UNA CUENTA VIVA» POR LA HUELLA DEL DOCUMENTO (PDC, 16 dic) — server-only.
 *
 * Lo llama SOLO `aplicarAprobacion`, dentro de su transacción y con `User` bloqueado. Decide si el
 * documento que Didit acaba de aprobar es de esta cuenta o ya lo tiene OTRA cuenta viva.
 *
 * ┌─ EL CANDADO ES EL ÍNDICE, NO UNA LECTURA ─────────────────────────────────────────────────────────┐
 * │ Dos cuentas que se aprueban a la vez con el mismo documento no se ven la una a la otra con un     │
 * │ `SELECT`: cada una lee el mundo de antes. Con `innodb_snapshot_isolation` (MariaDB 11.8), además, │
 * │ un `SELECT` normal devuelve la instantánea y uno bloqueante de una fila cambiada después falla con │
 * │ 1020. Así que la dueña no se COMPRUEBA: se OCUPA. `huellaViva` es UNIQUE y vale la huella solo en │
 * │ la fila de la cuenta que la tiene; reclamarla es un `UPDATE IGNORE` que pone ahí la huella. Si    │
 * │ otra transacción ya la puso (confirmada o no), InnoDB espera a que termine y el IGNORE no escribe │
 * │ nada: 0 filas = la tiene otra. Una sola gana, sin carreras.                                       │
 * │                                                                                                    │
 * │ TODO VA ANTES DE CUALQUIER LECTURA NORMAL de la transacción (y lo que se lee aquí es bloqueante o │
 * │ de filas propias): así no hay instantánea vieja con la que tropezar. `aplicarAprobacion` lo llama  │
 * │ justo después del `FOR UPDATE` de `User`.                                                         │
 * └────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Las huellas de cuentas BORRADAS no bloquean: el borrado pone su `huellaViva` a NULL (la fila se
 * conserva). Las de las claves de huella ANTERIORES (rotación) se buscan también como dueñas.
 */
import "server-only";

import { randomUUID } from "node:crypto";

import { Prisma } from "@/generated/prisma/client";
import type { Db } from "@/server/db/types";

export type HuellaReclamada =
  /** El documento es de esta cuenta (lo acaba de reclamar o ya lo tenía). */
  | { estado: "PROPIA" }
  /** Lo tiene OTRA cuenta viva: esta no queda habilitada. */
  | { estado: "OTRA_VIVA"; otraUserId: string };

export async function reclamarHuellaDocumento(
  tx: Db,
  entrada: {
    userId: string;
    /** `huellasDocumento(...)`: la actual primero y las de claves anteriores detrás. */
    huellas: readonly [string, ...string[]];
    verificacionId: string;
    ahora: Date;
  },
): Promise<HuellaReclamada> {
  const [actual, ...anteriores] = entrada.huellas;

  // 1. Con una clave ANTERIOR, la dueña puede estar guardada con otra huella: si es de otra cuenta
  //    viva, manda ella. Lectura BLOQUEANTE (y antes de cualquier lectura normal: ver arriba).
  if (anteriores.length > 0) {
    const viejas = await tx.$queryRaw<{ userId: string }[]>`
      SELECT \`userId\` FROM \`DocumentoHuella\`
      WHERE \`huellaViva\` IN (${Prisma.join(anteriores)}) AND \`userId\` <> ${entrada.userId}
      LOCK IN SHARE MODE`;
    if (viejas[0]) return { estado: "OTRA_VIVA", otraUserId: viejas[0].userId };
  }

  // 2. La fila de ESTA cuenta con este documento (una por cuenta y documento). Si ya existía, se queda.
  await tx.$executeRaw`
    INSERT IGNORE INTO \`DocumentoHuella\` (\`id\`, \`huella\`, \`userId\`, \`huellaViva\`, \`verificacionId\`, \`creadaEn\`)
    VALUES (${randomUUID()}, ${actual}, ${entrada.userId}, NULL, ${entrada.verificacionId}, ${entrada.ahora})`;

  // 3. RECLAMARLA: el UNIQUE de `huellaViva` decide. Si otra la tiene (o la está reclamando ahora),
  //    InnoDB espera a que confirme y el IGNORE no escribe.
  await tx.$executeRaw`
    UPDATE IGNORE \`DocumentoHuella\` SET \`huellaViva\` = \`huella\`
    WHERE \`huella\` = ${actual} AND \`userId\` = ${entrada.userId}`;
  // La verificación que la trajo por última vez, gane o no (el panel marca ESA fila). Aparte: un
  // `UPDATE IGNORE` que choca con el UNIQUE no escribe NADA de la fila, tampoco esto.
  await tx.$executeRaw`
    UPDATE \`DocumentoHuella\` SET \`verificacionId\` = ${entrada.verificacionId}
    WHERE \`huella\` = ${actual} AND \`userId\` = ${entrada.userId}`;

  // 4. ¿Quedó a nuestro nombre? (fila propia, bloqueante: lee la última versión).
  const mia = await tx.$queryRaw<{ huellaViva: string | null }[]>`
    SELECT \`huellaViva\` FROM \`DocumentoHuella\`
    WHERE \`huella\` = ${actual} AND \`userId\` = ${entrada.userId} FOR UPDATE`;
  if (mia[0]?.huellaViva === actual) return { estado: "PROPIA" };

  // 5. No: la tiene otra cuenta viva. Cuál, para el aviso y el panel.
  const duena = await tx.$queryRaw<{ userId: string }[]>`
    SELECT \`userId\` FROM \`DocumentoHuella\` WHERE \`huellaViva\` = ${actual} LOCK IN SHARE MODE`;
  if (!duena[0]) {
    // No debería pasar (el UNIQUE no dejó reclamarla, así que alguien la tiene): falla cerrada y que
    // el job lo reintente, en vez de habilitar sin saber.
    throw new Error("huella del documento sin dueña tras un reclamo fallido");
  }
  return { estado: "OTRA_VIVA", otraUserId: duena[0].userId };
}
