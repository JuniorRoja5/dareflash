/**
 * ABRIR UNA VERIFICACIÓN DE IDENTIDAD Y DECIR EN QUÉ VA (PV2) — server-only.
 *
 * `POST /api/verificacion/sesion` lo usa en dos tiempos, y el orden importa:
 *  1. `prepararSesion`, en una transacción con `User` bloqueado: ¿ya está habilitado?, ¿es menor?,
 *     ¿le quedan intentos? (la regla de `lib/verificacion-intentos`). La transacción TERMINA aquí:
 *     nunca se mantiene un cerrojo durante una llamada HTTP a Didit.
 *  2. Fuera de ella, la ruta llama a Didit y, con lo que devuelve, `registrarSesion`.
 *
 * ┌─ LA CARRERA ACEPTADA ───────────────────────────────────────────────────────────────────────────┐
 * │ Entre el 1 y el 2 no hay cerrojo, así que dos peticiones simultáneas pueden contar lo mismo y     │
 * │ pasar las dos. Didit, con el mismo usuario y el mismo workflow, devuelve casi siempre la MISMA     │
 * │ sesión sin terminar (una fila, un intento). Si no lo hace, se cuela UN intento de más. Aceptado:  │
 * │ el rate-limit por usuario (5/h) acota cuántas veces puede intentarse, y el tope es de coste, no de │
 * │ seguridad.                                                                                        │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * `estadoDeVerificacion` es lo que ve la persona (`GET /api/verificacion/estado`): UNA lectura, sin
 * PII y sin el id de la sesión en Didit.
 */
import "server-only";

import type { EntornoDidit, EstadoVerificacion } from "@/config/constants";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { habilitacionIdentidad, SELECT_IDENTIDAD } from "@/lib/identidad-verificada";
import { esRutaLocalSegura } from "@/lib/ruta-siguiente";
import { intentosDeVerificacion } from "@/lib/verificacion-intentos";

export type RechazoPrepararSesion = "YA_VERIFICADO" | "MENOR" | "LIMITE" | "NO_EXISTE";

export async function prepararSesion(
  db: PrismaClient,
  entrada: { userId: string; entorno: EntornoDidit; ahora: Date },
): Promise<{ ok: true; idioma: string | null } | { ok: false; rechazo: RechazoPrepararSesion }> {
  return db.$transaction(async (tx) => {
    // `User` bloqueado PRIMERO (el orden de cerrojos de siempre). La lectura de después es la normal:
    // dentro de esta transacción nadie más escribe las filas de esta persona, y la que se cuela por la
    // carrera de arriba está aceptada.
    await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${entrada.userId} FOR UPDATE`;
    const u = await tx.user.findUnique({
      where: { id: entrada.userId },
      select: {
        ...SELECT_IDENTIDAD,
        idioma: true,
        verificacionesIdentidad: { select: { estado: true, creadaEn: true } },
      },
    });
    if (!u) return { ok: false as const, rechazo: "NO_EXISTE" as const };
    if (u.identidadMenorEn !== null) return { ok: false as const, rechazo: "MENOR" as const };
    // ¿Ya habilitado EN ESTE ENTORNO? Una aprobación de sandbox no cuenta en live: ahí tiene que
    // verificarse de verdad.
    if (u.identidadAprobadaId !== null && u.identidadAprobadaEntorno === entrada.entorno) {
      return { ok: false as const, rechazo: "YA_VERIFICADO" as const };
    }
    if (!intentosDeVerificacion(u.verificacionesIdentidad, entrada.ahora).puede) {
      return { ok: false as const, rechazo: "LIMITE" as const };
    }
    return { ok: true as const, idioma: u.idioma };
  });
}

/**
 * Apunta la sesión que devolvió Didit. Por `diditSessionId`: si Didit reutilizó una sesión sin
 * terminar, la fila ya existe y solo se actualiza adónde volver.
 *
 * UNA FILA DE OTRA PERSONA con ese id no se toca y devuelve `OTRA_CUENTA`: la ruta NO entrega la URL
 * (sería la verificación de otra persona). No debería pasar —Didit reutiliza por `vendor_data`, que es
 * el id de quien la abre—, pero si pasa es una fuga de datos y se corta aquí.
 */
export async function registrarSesion(
  db: PrismaClient,
  entrada: {
    userId: string;
    diditSessionId: string;
    entorno: EntornoDidit;
    estado: EstadoVerificacion;
    siguiente: string | null | undefined;
  },
): Promise<"APUNTADA" | "OTRA_CUENTA"> {
  const siguiente = esRutaLocalSegura(entrada.siguiente) ? entrada.siguiente : null;
  const existente = await db.verificacionIdentidad.findUnique({
    where: { diditSessionId: entrada.diditSessionId },
    select: { id: true, userId: true },
  });
  if (existente) {
    if (existente.userId !== entrada.userId) {
      console.error(
        `[verificacion] ANOMALÍA: Didit devolvió la sesión ${entrada.diditSessionId}, que es de otra cuenta`,
      );
      return "OTRA_CUENTA";
    }
    await db.verificacionIdentidad.update({ where: { id: existente.id }, data: { siguiente } });
    return "APUNTADA";
  }
  try {
    await db.verificacionIdentidad.create({
      data: {
        userId: entrada.userId,
        diditSessionId: entrada.diditSessionId,
        entorno: entrada.entorno,
        estado: entrada.estado,
        siguiente,
      },
    });
  } catch (e) {
    // Dos peticiones con la misma sesión reutilizada a la vez: la otra ya la apuntó. Se vuelve a mirar
    // de quién es, por si la que ganó fuera de otra cuenta.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const ganadora = await db.verificacionIdentidad.findUnique({
        where: { diditSessionId: entrada.diditSessionId },
        select: { userId: true },
      });
      return ganadora?.userId === entrada.userId ? "APUNTADA" : "OTRA_CUENTA";
    }
    throw e;
  }
  return "APUNTADA";
}

/** Lo que ve la persona de su verificación. Sin PII y sin el id de la sesión en Didit. */
export interface EstadoParaLaPersona {
  /** El estado de su última sesión, o `null` si nunca ha empezado una. */
  estado: EstadoVerificacion | null;
  intentosRestantes: number;
  habilitado: boolean;
}

export async function estadoDeVerificacion(
  db: PrismaClient,
  entrada: { userId: string; entorno: EntornoDidit | null; disponible: boolean; ahora: Date },
): Promise<EstadoParaLaPersona> {
  const u = await db.user.findUnique({
    where: { id: entrada.userId },
    select: {
      ...SELECT_IDENTIDAD,
      verificacionesIdentidad: {
        select: { estado: true, creadaEn: true },
        orderBy: [{ creadaEn: "desc" }, { id: "desc" }],
      },
    },
  });
  const filas = u?.verificacionesIdentidad ?? [];
  const habilitado = u
    ? habilitacionIdentidad(u, {
        exigida: true,
        disponible: entrada.disponible,
        entorno: entrada.entorno,
      }).participa
    : false;
  return {
    estado: (filas[0]?.estado as EstadoVerificacion | undefined) ?? null,
    intentosRestantes: intentosDeVerificacion(filas, entrada.ahora).restantes,
    habilitado,
  };
}
