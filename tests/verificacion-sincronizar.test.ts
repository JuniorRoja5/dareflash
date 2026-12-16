/**
 * EL JOB QUE SINCRONIZA UNA VERIFICACIÓN CON DIDIT, Y EL BARRIDO QUE LO ENCOLA (PV2).
 *
 *  1. Aplica lo que dice el GET, no el evento: aunque lo encolara un «Declined», si Didit dice
 *     «Approved», la fila queda APROBADA y `User` habilitado (los tres campos, juntos). Y purga.
 *  2. Nunca baja de estado: una fila purgada no cambia; una aprobación más antigua no pisa a una más
 *     nueva; una fila de OTRA persona no aprueba a nadie.
 *  3. Aprobada y menor → `identidadMenorEn`, sin aprobación ni nombre en `User`. Aprobada sin nombre o
 *     sin fecha → no habilita y NO purga.
 *  4. Rechazada → purga; en revisión → no purga; reenviada → no purga; caducada/abandonada → purga;
 *     GET 404 → CADUCADA; cuenta borrada → solo purga; clave rechazada → lanza.
 *  5. El barrido encola lo atascado (una vez por tramo) y no encola lo purgado.
 *
 * Para romperlo: aplicar el estado del evento (rojo 1); quitar el `purgadaEn: null` o la comparación
 * de `creadaEn` o el `userId` del where (rojo 2); habilitar sin `mayorDeEdad === true` (rojo 3); purgar
 * una en revisión (rojo 4); encolar las purgadas (rojo 5).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DecisionDidit } from "../src/server/services/didit";
import { DiditClaveRechazada, DiditNoExiste } from "../src/server/services/didit";
import { leerNombreVerificado } from "../src/lib/titular-coincide";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { clienteDiditFalso } from "./helpers/didit-falso";
import { documentoDe, huellasDe } from "./helpers/huella-documento";

const H = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));

const { aplicarAprobacion, reconciliarVerificaciones, sincronizarVerificacion } =
  await import("../src/server/services/verificacion-sincronizar");
const { descifrarNombreVerificado } = await import("../src/server/security/cifrado-pagos");
const { falso } = await import("./helpers/valores-falsos");

const AHORA = new Date("2026-12-04T12:00:00.000Z");
const CONFIG = { apiKey: falso("didit-api-sync"), workflowId: "wf", entorno: "live" as const };
const APP_URL = "https://x.test";
const MARTA = { nombre: "Marta", apellidos: "Ruiz Gómez" };

let prisma: PrismaClient;
let userId: string;
beforeAll(() => {
  prisma = createTestPrisma();
  H.env = { PAGOS_SECRET: falso("pagos-sincronizar-de-cuarenta-caracteres") };
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma);
});

async function fila(
  o: { userId?: string; estado?: string; creadaEn?: Date; purgadaEn?: Date; entorno?: string } = {},
) {
  return prisma.verificacionIdentidad.create({
    data: {
      userId: o.userId ?? userId,
      diditSessionId: randomUUID(),
      entorno: o.entorno ?? "live",
      estado: o.estado ?? "EN_CURSO",
      ...(o.creadaEn ? { creadaEn: o.creadaEn } : {}),
      ...(o.purgadaEn ? { purgadaEn: o.purgadaEn } : {}),
    },
  });
}

const decision = (d: Partial<DecisionDidit> = {}): DecisionDidit => ({
  estado: "APROBADA",
  entorno: "live",
  vendorData: userId,
  nombre: MARTA,
  mayorDeEdad: true,
  documento: documentoDe(userId),
  ...d,
});

async function sincronizar(id: string, d: DecisionDidit | Error) {
  const cliente = clienteDiditFalso({
    decision: async () => {
      if (d instanceof Error) throw d;
      return d;
    },
  });
  await sincronizarVerificacion(prisma, { cliente, config: CONFIG, appUrl: APP_URL }, id, AHORA);
  return cliente;
}

const usuario = () =>
  prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      identidadAprobadaId: true,
      identidadAprobadaEntorno: true,
      identidadMenorEn: true,
      nombreVerificadoCifrado: true,
    },
  });
const estadoDe = async (id: string) =>
  prisma.verificacionIdentidad.findUniqueOrThrow({
    where: { id },
    select: { estado: true, decididaEn: true, purgadaEn: true },
  });

describe("aplica lo que dice el GET", () => {
  it("Approved (aunque el evento fuera un Declined viejo) → APROBADA, User habilitado, purgada", async () => {
    const f = await fila();
    const cliente = await sincronizar(f.id, decision());
    const u = await usuario();
    expect(u.identidadAprobadaId).toBe(f.id);
    expect(u.identidadAprobadaEntorno).toBe("live");
    // Nombre y apellidos por SEPARADO (PV4): el comparador del titular los necesita así.
    expect(leerNombreVerificado(descifrarNombreVerificado(u.nombreVerificadoCifrado!))).toEqual(
      MARTA,
    );
    expect(await estadoDe(f.id)).toMatchObject({
      estado: "APROBADA",
      decididaEn: AHORA,
      purgadaEn: AHORA,
    });
    expect(cliente.llamadas).toEqual([`leer:${f.diditSessionId}`, `borrar:${f.diditSessionId}`]);
  });

  it("una fila purgada no cambia, ni se pregunta a Didit", async () => {
    const f = await fila({ estado: "RECHAZADA", purgadaEn: AHORA });
    const cliente = await sincronizar(f.id, decision());
    expect(cliente.llamadas).toEqual([]);
    expect((await usuario()).identidadAprobadaId).toBe(null);
  });
});

describe("aplicarAprobacion: el único escritor, y nunca baja", () => {
  it("una fila de OTRA persona no aprueba a nadie", async () => {
    const otra = await crearUsuario(prisma);
    const f = await fila({ userId: otra });
    expect(
      await aplicarAprobacion(prisma, {
        verificacionId: f.id,
        userId,
        huellasDocumento: huellasDe(userId),
        nombre: MARTA,
        appUrl: APP_URL,
        ahora: AHORA,
      }),
    ).toEqual({ aplicada: false });
    expect((await usuario()).identidadAprobadaId).toBe(null);
  });

  it("una aprobación más antigua no pisa a una más nueva", async () => {
    const vieja = await fila({ creadaEn: new Date("2026-11-01T00:00:00Z") });
    const nueva = await fila({ creadaEn: new Date("2026-12-01T00:00:00Z") });
    await aplicarAprobacion(prisma, {
      verificacionId: nueva.id,
      userId,
      huellasDocumento: huellasDe(userId),
      nombre: MARTA,
      appUrl: APP_URL,
      ahora: AHORA,
    });
    const r = await aplicarAprobacion(prisma, {
      verificacionId: vieja.id,
      userId,
      huellasDocumento: huellasDe(userId),
      nombre: { nombre: "Otra", apellidos: "Persona" },
      appUrl: APP_URL,
      ahora: AHORA,
    });
    expect(r.aplicada).toBe(false);
    const u = await usuario();
    expect(u.identidadAprobadaId).toBe(nueva.id);
    // Nombre y apellidos por SEPARADO (PV4): el comparador del titular los necesita así.
    expect(leerNombreVerificado(descifrarNombreVerificado(u.nombreVerificadoCifrado!))).toEqual(
      MARTA,
    );
  });
});

describe("aprobada, pero", () => {
  it("menor → identidadMenorEn, sin aprobación ni nombre; purgada", async () => {
    const f = await fila();
    await sincronizar(f.id, decision({ mayorDeEdad: false }));
    expect(await usuario()).toEqual({
      identidadAprobadaId: null,
      identidadAprobadaEntorno: null,
      identidadMenorEn: AHORA,
      nombreVerificadoCifrado: null,
    });
    expect(await estadoDe(f.id)).toMatchObject({ estado: "APROBADA", purgadaEn: AHORA });
  });

  it.each([
    ["sin nombre", { nombre: null }],
    ["sin fecha de nacimiento", { mayorDeEdad: null }],
  ])("%s → no habilita y NO purga", async (_c, d) => {
    const f = await fila();
    const cliente = await sincronizar(f.id, decision(d));
    expect((await usuario()).identidadAprobadaId).toBe(null);
    expect((await estadoDe(f.id)).purgadaEn).toBe(null);
    expect(cliente.llamadas.some((l) => l.startsWith("borrar"))).toBe(false);
  });

  it("de otro entorno o de otra cuenta → nada", async () => {
    const f = await fila();
    await sincronizar(f.id, decision({ entorno: "sandbox" }));
    await sincronizar(f.id, decision({ vendorData: "otra" }));
    expect((await usuario()).identidadAprobadaId).toBe(null);
    expect(await estadoDe(f.id)).toMatchObject({ estado: "EN_CURSO", purgadaEn: null });
  });
});

describe("el resto de estados", () => {
  it.each([
    ["RECHAZADA", { estado: "RECHAZADA", purgada: true, decidida: true }],
    ["EN_REVISION", { estado: "EN_REVISION", purgada: false, decidida: true }],
    ["REENVIADA", { estado: "REENVIADA", purgada: false, decidida: false }],
    ["CADUCADA", { estado: "CADUCADA", purgada: true, decidida: false }],
    ["ABANDONADA", { estado: "ABANDONADA", purgada: true, decidida: false }],
  ] as const)("%s", async (estado, esperado) => {
    const f = await fila();
    await sincronizar(f.id, decision({ estado, nombre: null, mayorDeEdad: null }));
    const e = await estadoDe(f.id);
    expect(e.estado).toBe(esperado.estado);
    expect(e.purgadaEn !== null).toBe(esperado.purgada);
    expect(e.decididaEn !== null).toBe(esperado.decidida);
    expect((await usuario()).identidadAprobadaId).toBe(null);
  });

  it("GET 404 → CADUCADA (y nada que purgar)", async () => {
    const f = await fila();
    await sincronizar(f.id, new DiditNoExiste("leer decisión"));
    expect(await estadoDe(f.id)).toMatchObject({ estado: "CADUCADA", purgadaEn: AHORA });
  });

  it("clave rechazada → lanza (reintento con backoff)", async () => {
    const f = await fila();
    await expect(
      sincronizar(f.id, new DiditClaveRechazada("leer decisión", 401)),
    ).rejects.toBeInstanceOf(DiditClaveRechazada);
  });

  it("cuenta borrada → solo se purga en Didit; en User no se escribe nada", async () => {
    const f = await fila();
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: AHORA } });
    const cliente = await sincronizar(f.id, decision());
    expect(cliente.llamadas).toEqual([`borrar:${f.diditSessionId}`]);
    expect((await usuario()).identidadAprobadaId).toBe(null);
    expect((await estadoDe(f.id)).purgadaEn).toEqual(AHORA);
  });
});

describe("el barrido de reconciliación", () => {
  const encolados = async () =>
    (await prisma.job.findMany({ where: { type: "VERIFICACION_SINCRONIZAR" } })).map(
      (j) => (j.payload as { verificacionId: string }).verificacionId,
    );

  it("encola lo atascado, una vez por tramo, y no lo purgado ni lo reciente", async () => {
    const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);
    const atascada = await fila({ creadaEn: hace(31) });
    const reciente = await fila({ creadaEn: hace(5) });
    const enRevision = await fila({ estado: "EN_REVISION" });
    const decididaSinPurgar = await fila({ estado: "RECHAZADA" });
    const purgada = await fila({ estado: "RECHAZADA", purgadaEn: hace(60) });

    expect(await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 })).toEqual({
      encolados: 3,
    });
    expect((await encolados()).sort()).toEqual(
      [atascada.id, enRevision.id, decididaSinPurgar.id].sort(),
    );
    expect(await encolados()).not.toContain(reciente.id);
    expect(await encolados()).not.toContain(purgada.id);

    // En el mismo tramo, no repite.
    expect(await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 })).toEqual({
      encolados: 0,
    });
  });

  it("el payload de lo que encola es SOLO { verificacionId }", async () => {
    await fila({ estado: "RECHAZADA" });
    await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 });
    const [job] = await prisma.job.findMany();
    expect(Object.keys(job!.payload as object)).toEqual(["verificacionId"]);
  });
});

describe("el barrido rota: cada categoría con su cupo (corrección del 5 dic)", () => {
  const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);
  const idsEncolados = async () =>
    new Set(
      (await prisma.job.findMany({ where: { type: "VERIFICACION_SINCRONIZAR" } })).map(
        (j) => (j.payload as { verificacionId: string }).verificacionId,
      ),
    );

  it("60 atascadas no dejan sin turno a la de revisión ni a la decidida sin purgar", async () => {
    for (let i = 0; i < 60; i += 1) await fila({ creadaEn: hace(40) });
    const sinPurgar = await fila({ estado: "RECHAZADA" });
    const revision = await fila({ estado: "EN_REVISION" });

    await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 });
    const ids = await idsEncolados();
    expect(ids.has(sinPurgar.id), "la decidida sin purgar no tuvo turno").toBe(true);
    expect(ids.has(revision.id), "la de revisión no tuvo turno").toBe(true);
  });

  it("las 60 atascadas se encolan todas en dos barridos (rotan por sincronizadaEn)", async () => {
    const atascadas = [];
    for (let i = 0; i < 60; i += 1) atascadas.push(await fila({ creadaEn: hace(40) }));
    const sigueEnCurso = clienteDiditFalso({
      decision: async () => decision({ estado: "EN_CURSO" }),
    });

    await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 });
    // El job corre para cada una (como en producción) y apunta su sincronización.
    for (const id of await idsEncolados()) {
      await sincronizarVerificacion(
        prisma,
        { cliente: sigueEnCurso, config: CONFIG, appUrl: APP_URL },
        id,
        AHORA,
      );
    }
    const despues = new Date(AHORA.getTime() + 15 * 60_000);
    await reconciliarVerificaciones(prisma, { ahora: despues, lote: 50 });

    const ids = await idsEncolados();
    expect(atascadas.every((a) => ids.has(a.id))).toBe(true);
  });

  it("una atascada de más de 3 h no se vuelve a encolar antes de 6 h", async () => {
    const vieja = await fila({ creadaEn: hace(4 * 60) });
    await prisma.verificacionIdentidad.update({
      where: { id: vieja.id },
      data: { sincronizadaEn: hace(60) },
    });
    await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 });
    expect((await idsEncolados()).has(vieja.id)).toBe(false);

    await prisma.verificacionIdentidad.update({
      where: { id: vieja.id },
      data: { sincronizadaEn: hace(6 * 60 + 1) },
    });
    await reconciliarVerificaciones(prisma, { ahora: AHORA, lote: 50 });
    expect((await idsEncolados()).has(vieja.id)).toBe(true);
  });

  it("el job apunta sincronizadaEn en cada ejecución, también sin cambios o por anomalía; no en una purgada", async () => {
    const sinCambios = await fila({ estado: "EN_CURSO" });
    await sincronizar(sinCambios.id, decision({ estado: "EN_CURSO" }));
    const anomala = await fila();
    await sincronizar(anomala.id, decision({ entorno: "sandbox" }));
    const purgada = await fila({ estado: "RECHAZADA", purgadaEn: hace(10) });
    await sincronizar(purgada.id, decision());

    const sincro = async (id: string) =>
      (await prisma.verificacionIdentidad.findUniqueOrThrow({ where: { id } })).sincronizadaEn;
    expect(await sincro(sinCambios.id)).toEqual(AHORA);
    expect(await sincro(anomala.id)).toEqual(AHORA);
    expect(await sincro(purgada.id)).toBe(null);
  });
});
