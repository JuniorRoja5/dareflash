/**
 * EL AVISO Y EL CORREO DEL RESULTADO DE UNA VERIFICACIÓN (PV3 · D), por el job de verdad
 * (`sincronizarVerificacion`; solo Didit va doblado).
 *
 *  1. Aprobada (y aplicada) → aviso IDENTIDAD_VERIFICADA + correo; rechazada → aviso + correo; menor →
 *     solo la campana; en revisión → nada.
 *  2. UNA VEZ por fila y estado: dos sincronizaciones dejan un aviso y un correo.
 *  3. Una cuenta borrada no recibe nada. Una aprobación más antigua que NO se aplica, tampoco.
 *  4. El correo, en el idioma guardado de la persona, y sin datos personales (ni el nombre).
 *
 * Para romperlo: avisar antes de comprobar `aplicada` (rojo 3); quitar la `idempotencyKey` del correo
 * (rojo 2); mirar `deletedAt` en otro sitio que no sea antes de avisar (rojo 3); componer el correo con
 * `textosCorreo("es", …)` fijo (rojo 4).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DecisionDidit } from "../src/server/services/didit";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { clienteDiditFalso } from "./helpers/didit-falso";
import { documentoDe, huellasDe } from "./helpers/huella-documento";

const H = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));

const { aplicarAprobacion, sincronizarVerificacion } =
  await import("../src/server/services/verificacion-sincronizar");
const { avisarResultadoIdentidad, correoResultadoIdentidad } =
  await import("../src/server/services/verificacion-resultado");
const { falso } = await import("./helpers/valores-falsos");

const AHORA = new Date("2026-12-04T12:00:00.000Z");
const CONFIG = { apiKey: falso("didit-api-resultado"), workflowId: "wf", entorno: "live" as const };
const APP_URL = "https://x.test";
const MARTA = { nombre: "Marta", apellidos: "Ruiz Gómez" };

let prisma: PrismaClient;
let userId: string;
beforeAll(() => {
  prisma = createTestPrisma();
  H.env = { PAGOS_SECRET: falso("pagos-resultado-de-cuarenta-caracteres-x") };
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma);
  // El helper crea la cuenta sin correo (y sin correo no hay a quién escribir: solo la campana).
  await prisma.user.update({ where: { id: userId }, data: { email: `${userId}@x.test` } });
});

const fila = (o: { estado?: string; creadaEn?: Date } = {}) =>
  prisma.verificacionIdentidad.create({
    data: {
      userId,
      diditSessionId: randomUUID(),
      entorno: "live",
      estado: o.estado ?? "EN_CURSO",
      ...(o.creadaEn ? { creadaEn: o.creadaEn } : {}),
    },
  });

const decision = (d: Partial<DecisionDidit> = {}): DecisionDidit => ({
  estado: "APROBADA",
  entorno: "live",
  vendorData: userId,
  nombre: MARTA,
  mayorDeEdad: true,
  documento: documentoDe(userId),
  ...d,
});

/** Sincroniza SIN purgar (Didit no borra): así la segunda pasada vuelve a aplicar la transición. */
async function sincronizar(id: string, d: DecisionDidit) {
  const cliente = clienteDiditFalso({
    decision: async () => d,
    borrar: async () => {
      throw new Error("Didit no borra en este caso");
    },
  });
  await sincronizarVerificacion(
    prisma,
    { cliente, config: CONFIG, appUrl: APP_URL },
    id,
    AHORA,
  ).catch((e: unknown) => {
    // El borrado falla A PROPÓSITO (la transición ya se confirmó); cualquier otro error sube.
    if (!(e instanceof Error && e.message === "Didit no borra en este caso")) throw e;
  });
}

const avisos = () =>
  prisma.notification.findMany({
    where: { userId },
    select: { tipo: true, refType: true, refId: true, datos: true },
  });
const correos = async () =>
  (await prisma.job.findMany({ where: { type: "SEND_EMAIL" } })).map((j) => ({
    clave: j.idempotencyKey,
    msg: j.payload as { to: string; subject: string; text: string; html: string },
  }));

describe("un aviso por transición, y solo por las que lo llevan", () => {
  it("aprobada → aviso IDENTIDAD_VERIFICADA + un correo; dos pasadas, uno de cada", async () => {
    const f = await fila();
    await sincronizar(f.id, decision());
    await sincronizar(f.id, decision());
    expect(await avisos()).toEqual([
      { tipo: "IDENTIDAD_VERIFICADA", refType: "VERIFICACION", refId: f.id, datos: {} },
    ]);
    const c = await correos();
    expect(c).toHaveLength(1);
    expect(c[0]!.clave).toBe(`verif-resultado:${f.id}:APROBADA`);
  });

  it("rechazada → aviso IDENTIDAD_RECHAZADA + un correo con el botón de volver a intentarlo", async () => {
    const f = await fila();
    await sincronizar(f.id, decision({ estado: "RECHAZADA", nombre: null, mayorDeEdad: null }));
    await sincronizar(f.id, decision({ estado: "RECHAZADA", nombre: null, mayorDeEdad: null }));
    expect((await avisos()).map((a) => a.tipo)).toEqual(["IDENTIDAD_RECHAZADA"]);
    const c = await correos();
    expect(c.map((x) => x.clave)).toEqual([`verif-resultado:${f.id}:RECHAZADA`]);
    expect(c[0]!.msg.text).toContain("/verificacion");
  });

  it("menor → solo la campana, sin correo", async () => {
    const f = await fila();
    await sincronizar(f.id, decision({ mayorDeEdad: false }));
    expect((await avisos()).map((a) => a.tipo)).toEqual(["IDENTIDAD_NO_HABILITADA"]);
    expect(await correos()).toEqual([]);
  });

  it("en revisión → nada (lo dice la pantalla)", async () => {
    const f = await fila();
    await sincronizar(f.id, decision({ estado: "EN_REVISION", nombre: null, mayorDeEdad: null }));
    expect(await avisos()).toEqual([]);
    expect(await correos()).toEqual([]);
  });
});

describe("a quién NO se avisa", () => {
  it("una cuenta borrada no recibe nada", async () => {
    const f = await fila();
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: AHORA } });
    await sincronizar(f.id, decision({ estado: "RECHAZADA", nombre: null, mayorDeEdad: null }));
    expect(await avisos()).toEqual([]);
    expect(await correos()).toEqual([]);
  });

  it("…y tampoco si se llama directamente (la función se defiende sola, sin fiarse del job)", async () => {
    const f = await fila();
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: AHORA } });
    await avisarResultadoIdentidad(prisma, {
      verificacionId: f.id,
      userId,
      resultado: { tipo: "APROBADA" },
      appUrl: APP_URL,
      ahora: AHORA,
    });
    expect(await avisos()).toEqual([]);
    expect(await correos()).toEqual([]);
  });

  it("una aprobación más antigua que no se aplica no avisa", async () => {
    const vieja = await fila({ creadaEn: new Date("2026-11-01T00:00:00Z") });
    const nueva = await fila({ creadaEn: new Date("2026-12-01T00:00:00Z") });
    const entrada = {
      userId,
      nombre: MARTA,
      huellasDocumento: huellasDe(userId),
      appUrl: APP_URL,
      ahora: AHORA,
    };
    await aplicarAprobacion(prisma, { ...entrada, verificacionId: nueva.id });
    expect(await aplicarAprobacion(prisma, { ...entrada, verificacionId: vieja.id })).toEqual({
      aplicada: false,
    });
    expect((await avisos()).map((a) => a.refId)).toEqual([nueva.id]);
    expect((await correos()).map((c) => c.clave)).toEqual([`verif-resultado:${nueva.id}:APROBADA`]);
  });
});

describe("el correo, en su idioma y sin datos personales", () => {
  it("con el idioma guardado en alemán, el correo sale en alemán, sin el nombre", async () => {
    await prisma.user.update({ where: { id: userId }, data: { idioma: "de" } });
    const f = await fila();
    await sincronizar(f.id, decision());
    const [c] = await correos();
    expect(c!.msg.subject).toBe("Deine Identität ist bestätigt");
    expect(c!.msg.text).toContain(`${APP_URL}/de/retos`);
    for (const pii of ["Marta", "Ruiz"]) {
      expect(c!.msg.subject + c!.msg.text + c!.msg.html).not.toContain(pii);
    }
  });

  it("es y en: el asunto es la frase del aviso; sin intentos, sin botón", () => {
    const destino = { email: "a@x.test", appUrl: APP_URL };
    expect(correoResultadoIdentidad("es", destino, { tipo: "APROBADA" }).mensaje.subject).toBe(
      "Tu identidad está verificada",
    );
    expect(
      correoResultadoIdentidad("en", destino, { tipo: "RECHAZADA", conIntentos: true }).mensaje
        .subject,
    ).toBe("We couldn't verify your identity");
    const sin = correoResultadoIdentidad("es", destino, {
      tipo: "RECHAZADA",
      conIntentos: false,
    }).mensaje;
    expect(sin.text).not.toContain("http");
    expect(sin.html).not.toContain("/verificacion");
  });
});
