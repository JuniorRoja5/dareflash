/**
 * UNA PERSONA, UNA CUENTA VIVA: LA HUELLA DEL DOCUMENTO (PDC, 16 dic).
 *
 *  1. La primera cuenta que se aprueba con un documento se queda con él; la segunda queda APROBADA en
 *     Didit pero NO habilitada (`identidadDuplicadaEn`, sin id ni nombre en `User`), con su aviso (que
 *     lleva {soporte}) y otro a cada admin. El documento NO se guarda: solo su huella.
 *  2. El mismo documento escrito distinto (minúsculas, espacios, guiones) es el mismo.
 *  3. A LA VEZ: dos cuentas que se aprueban en paralelo con el mismo documento → una gana y la otra
 *     queda bloqueada. Varias rondas, sin carreras.
 *  4. Una cuenta BORRADA no bloquea: su huella se conserva pero deja de ser la viva. La persona puede
 *     volver con otra cuenta y verificarse; y la bloqueada, al reintentarlo, se habilita.
 *  5. El panel marca la fila perdedora con la cuenta que tiene el documento, y avisa (sin bloquear) de
 *     que el documento estuvo en una cuenta borrada.
 *  6. Volver a verificarse con el MISMO documento en la misma cuenta no la bloquea.
 *
 * Para romperlo: quitar el `UNIQUE` de `huellaViva` o reclamar con un `SELECT` en vez de ocuparla (rojo
 * 3); no soltar `huellaViva` al borrar (rojo 4); no normalizar el número (rojo 2); marcar también a la
 * cuenta que ganó (rojo 5).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DecisionDidit } from "../src/server/services/didit";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { clienteDiditFalso } from "./helpers/didit-falso";

vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      PAGOS_SECRET: falso("pagos-huella-documento-de-cuarenta-caracteres"),
      AUTH_SECRET: falso("auth-huella-documento"),
    },
  };
});

const { aplicarAprobacion, sincronizarVerificacion } =
  await import("../src/server/services/verificacion-sincronizar");
const { huellasDocumento } = await import("../src/server/security/cifrado-pagos");
const { borrarCuenta } = await import("../src/server/services/baja-cuenta");
const { listarVerificaciones } = await import("../src/server/services/verificaciones-panel");
const { falso } = await import("./helpers/valores-falsos");

const AHORA = new Date("2026-12-16T12:00:00.000Z");
const CONFIG = { apiKey: falso("didit-api-huella"), workflowId: "wf", entorno: "live" as const };
const APP_URL = "https://x.test";
const DOC = { pais: "ESP", tipo: "Identity Card", numero: "CAA000000" };

let prisma: PrismaClient;
let admin: string;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  admin = await crearUsuario(prisma);
  await prisma.user.update({ where: { id: admin }, data: { role: "ADMIN" } });
});

const fila = (userId: string, creadaEn = AHORA) =>
  prisma.verificacionIdentidad.create({
    data: { userId, diditSessionId: randomUUID(), entorno: "live", estado: "EN_CURSO", creadaEn },
  });

const decision = (userId: string, documento = DOC): DecisionDidit => ({
  estado: "APROBADA",
  entorno: "live",
  vendorData: userId,
  nombre: { nombre: "Marta", apellidos: "Ruiz Gómez" },
  mayorDeEdad: true,
  documento,
});

async function verificar(userId: string, documento = DOC, creadaEn = AHORA) {
  const f = await fila(userId, creadaEn);
  const cliente = clienteDiditFalso({ decision: async () => decision(userId, documento) });
  await sincronizarVerificacion(prisma, { cliente, config: CONFIG, appUrl: APP_URL }, f.id, AHORA);
  return f.id;
}

const usuario = (id: string) =>
  prisma.user.findUniqueOrThrow({
    where: { id },
    select: {
      identidadAprobadaId: true,
      identidadDuplicadaEn: true,
      nombreVerificadoCifrado: true,
    },
  });

describe("1 · el primero se queda el documento; el segundo, aprobado pero NO habilitado", () => {
  it("bloqueo, aviso a la persona y al equipo, y del documento solo la huella", async () => {
    const ana = await crearUsuario(prisma);
    const bea = await crearUsuario(prisma);
    const va = await verificar(ana);
    const vb = await verificar(bea);

    expect((await usuario(ana)).identidadAprobadaId).toBe(va);
    expect(await usuario(bea)).toEqual({
      identidadAprobadaId: null,
      identidadDuplicadaEn: AHORA,
      nombreVerificadoCifrado: null,
    });
    // La fila queda como la dejó Didit (APROBADA) y la sesión se purga igual.
    expect(
      await prisma.verificacionIdentidad.findUniqueOrThrow({
        where: { id: vb },
        select: { estado: true, purgadaEn: true },
      }),
    ).toEqual({ estado: "APROBADA", purgadaEn: AHORA });

    expect(
      await prisma.notification.findMany({
        where: { userId: bea, tipo: "IDENTIDAD_DUPLICADA" },
        select: { refType: true, refId: true },
      }),
    ).toEqual([{ refType: "VERIFICACION", refId: vb }]);
    expect(
      await prisma.notification.findMany({
        where: { userId: admin, tipo: "DOCUMENTO_DUPLICADO" },
        select: { refId: true },
      }),
    ).toEqual([{ refId: vb }]);
    // Ana no recibe nada de esto.
    expect(
      await prisma.notification.count({
        where: { userId: ana, tipo: { in: ["IDENTIDAD_DUPLICADA", "DOCUMENTO_DUPLICADO"] } },
      }),
    ).toBe(0);

    const huellas = await prisma.documentoHuella.findMany({ orderBy: { creadaEn: "asc" } });
    expect(huellas).toHaveLength(2);
    expect(huellas.filter((h) => h.huellaViva !== null).map((h) => h.userId)).toEqual([ana]);
    const [esperada] = huellasDocumento(DOC)!;
    expect(new Set(huellas.map((h) => h.huella))).toEqual(new Set([esperada]));
    const todo = JSON.stringify(huellas);
    for (const fuera of ["CAA000000", "ESP", "Identity"]) expect(todo).not.toContain(fuera);
  });
});

describe("2 · el mismo documento escrito distinto es el mismo", () => {
  it("minúsculas, espacios y guiones no lo esconden", async () => {
    const ana = await crearUsuario(prisma);
    const bea = await crearUsuario(prisma);
    await verificar(ana);
    await verificar(bea, { pais: "esp", tipo: "identity  card", numero: "caa-000 000" });
    expect((await usuario(bea)).identidadDuplicadaEn).toEqual(AHORA);
  });

  it("y otro documento no bloquea", async () => {
    const ana = await crearUsuario(prisma);
    const bea = await crearUsuario(prisma);
    await verificar(ana);
    const vb = await verificar(bea, { ...DOC, numero: "CAA000001" });
    expect(await usuario(bea)).toMatchObject({
      identidadAprobadaId: vb,
      identidadDuplicadaEn: null,
    });
  });
});

describe("3 · a la vez: una gana y la otra queda bloqueada, sin carreras", () => {
  it("varias rondas de dos aprobaciones en paralelo con el mismo documento", async () => {
    const huellas = huellasDocumento(DOC)!;
    for (let ronda = 0; ronda < 6; ronda++) {
      await resetDb(prisma);
      const [ana, bea] = [await crearUsuario(prisma), await crearUsuario(prisma)];
      const [fa, fb] = [await fila(ana), await fila(bea)];
      const nombre = { nombre: "Marta", apellidos: "Ruiz Gómez" };
      const resultados = await Promise.all(
        [
          { verificacionId: fa.id, userId: ana },
          { verificacionId: fb.id, userId: bea },
        ].map((e) =>
          aplicarAprobacion(prisma, {
            ...e,
            nombre,
            huellasDocumento: huellas,
            appUrl: APP_URL,
            ahora: AHORA,
          }),
        ),
      );
      expect(resultados.filter((r) => r.aplicada)).toHaveLength(1);
      expect(resultados.filter((r) => r.duplicada)).toHaveLength(1);
      const us = await prisma.user.findMany({
        where: { id: { in: [ana, bea] } },
        select: { identidadAprobadaId: true, identidadDuplicadaEn: true },
      });
      expect(us.filter((u) => u.identidadAprobadaId !== null)).toHaveLength(1);
      expect(us.filter((u) => u.identidadDuplicadaEn !== null)).toHaveLength(1);
      expect(await prisma.documentoHuella.count({ where: { huellaViva: { not: null } } })).toBe(1);
    }
  });
});

describe("4 · una cuenta borrada no bloquea", () => {
  it("la misma persona vuelve con otra cuenta y se verifica con su documento", async () => {
    const vieja = await crearUsuario(prisma);
    await verificar(vieja);
    expect(
      (
        await borrarCuenta(prisma, {
          userId: vieja,
          ahora: AHORA,
          palabra: "BORRAR",
          renuncia: null,
        })
      ).ok,
    ).toBe(true);
    // La huella se conserva (antifraude), pero ya no es la viva.
    expect(
      await prisma.documentoHuella.findMany({ select: { userId: true, huellaViva: true } }),
    ).toEqual([{ userId: vieja, huellaViva: null }]);

    const nueva = await crearUsuario(prisma);
    const v = await verificar(nueva);
    expect(await usuario(nueva)).toMatchObject({
      identidadAprobadaId: v,
      identidadDuplicadaEn: null,
    });
  });

  it("y la que estaba bloqueada se habilita al reintentarlo cuando la otra se borra", async () => {
    const ana = await crearUsuario(prisma);
    const bea = await crearUsuario(prisma);
    await verificar(ana);
    await verificar(bea, DOC, new Date(AHORA.getTime() - 60_000));
    expect((await usuario(bea)).identidadDuplicadaEn).toEqual(AHORA);

    await borrarCuenta(prisma, { userId: ana, ahora: AHORA, palabra: "BORRAR", renuncia: null });
    const v = await verificar(bea);
    expect(await usuario(bea)).toMatchObject({
      identidadAprobadaId: v,
      identidadDuplicadaEn: null,
    });
  });
});

describe("5 · el panel", () => {
  it("marca la fila perdedora con la cuenta que lo tiene, y no la ganadora", async () => {
    const ana = await crearUsuario(prisma);
    const bea = await crearUsuario(prisma);
    const va = await verificar(ana);
    const vb = await verificar(bea);
    const { items } = await listarVerificaciones(prisma, { filtro: "TODAS", ahora: AHORA });
    const de = (id: string) => items.find((i) => i.id === id)!;
    const alias = (
      await prisma.user.findUniqueOrThrow({ where: { id: ana }, select: { username: true } })
    ).username;
    expect(de(vb).documentoEnOtraCuenta).toEqual({ id: ana, alias });
    expect(de(va).documentoEnOtraCuenta).toBeNull();
    expect(de(va).documentoEnCuentaBorrada).toBe(false);
    expect(de(vb).documentoEnCuentaBorrada).toBe(false);
    // Y sale en las incidencias.
    const incid = await listarVerificaciones(prisma, { filtro: "INCIDENCIAS", ahora: AHORA });
    expect(incid.items.map((i) => i.id)).toContain(vb);
  });

  it("«ya estuvo en una cuenta borrada»: informa, sin bloquear", async () => {
    const vieja = await crearUsuario(prisma);
    await verificar(vieja);
    await borrarCuenta(prisma, { userId: vieja, ahora: AHORA, palabra: "BORRAR", renuncia: null });
    const nueva = await crearUsuario(prisma);
    const v = await verificar(nueva);
    const { items } = await listarVerificaciones(prisma, { filtro: "TODAS", ahora: AHORA });
    const f = items.find((i) => i.id === v)!;
    expect(f.documentoEnCuentaBorrada).toBe(true);
    expect(f.documentoEnOtraCuenta).toBeNull();
  });
});

describe("6 · volver a verificarse con el mismo documento en la misma cuenta", () => {
  it("no la bloquea", async () => {
    const ana = await crearUsuario(prisma);
    await verificar(ana, DOC, new Date(AHORA.getTime() - 60_000));
    const v2 = await verificar(ana);
    expect(await usuario(ana)).toMatchObject({
      identidadAprobadaId: v2,
      identidadDuplicadaEn: null,
    });
    expect(await prisma.documentoHuella.count()).toBe(1);
  });
});
