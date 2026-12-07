/**
 * LAS VERIFICACIONES EN EL PANEL (PV3b): los dos contadores, la lista y lo que NO lee.
 *
 * Invariantes:
 *  1. La cifra sube y baja con su fila: una EN_REVISION → 1; purgarla → 0.
 *  2. Las incidencias tienen sus cortes: atascada de más de caducidad + margen sí, de menos no; final
 *     sin borrar de más del margen sí, de menos no; menor reciente sí, viejo no.
 *  3. La cifra es la lista: el contador de cada pestaña y las filas de esa pestaña dicen lo mismo, y
 *     una fila que es incidencia por dos motivos cuenta UNA vez.
 *  4. Solo el admin: a un moderador no se le cuenta nada.
 *  5. Sin PII: la consulta de la lista no lee el nombre verificado ni el correo.
 *  6. Keyset: las páginas no se solapan ni se saltan filas, también con el mismo milisegundo.
 *
 * Para romperlos a propósito: quitar `purgadaEn: null` del filtro de revisión (rojo el 1); cambiar el
 * margen por 0 (rojo el 2); añadir `nombreVerificadoCifrado` o `email` a `SELECT_LISTA` (rojo el 5).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  VERIFICACION_PANEL_MENORES_DIAS,
  VERIFICACION_PANEL_PAGINA,
} from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { pendientesPanel } from "../src/server/services/pendientes-panel";
import {
  SELECT_LISTA,
  contarVerificaciones,
  decididasEnVentana,
  listarVerificaciones,
} from "../src/server/services/verificaciones-panel";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;
let userId: string;

const AHORA = new Date("2027-03-10T12:00:00.000Z");
const MIN = 60 * 1000;
const DIA = 24 * 60 * MIN;
/** Ventana de menores propuesta: 30 días, escrita. */
const DIAS_MENORES = 30;
const hace = (ms: number) => new Date(AHORA.getTime() - ms);
// LAS CIFRAS DEL ENCARGO, ESCRITAS: calcularlas con las mismas constantes que el código haría que el
// test las siguiera a ciegas (un margen a 0 seguiría en verde). Caducidad de la sesión (2 h) + 1 h.
const CORTE_ATASCADA = 3 * 60 * MIN;
const CORTE_SIN_BORRAR = 60 * MIN;

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma, { username: "persona_verif" });
});

async function fila(o: {
  estado: string;
  creadaEn?: Date;
  estadoEn?: Date;
  purgadaEn?: Date | null;
  userId?: string;
}) {
  return prisma.verificacionIdentidad.create({
    data: {
      userId: o.userId ?? userId,
      diditSessionId: randomUUID(),
      entorno: "sandbox",
      estado: o.estado,
      creadaEn: o.creadaEn ?? hace(10 * MIN),
      estadoEn: o.estadoEn ?? o.creadaEn ?? hace(10 * MIN),
      purgadaEn: o.purgadaEn ?? null,
    },
  });
}

const cifras = async (rol = "ADMIN") => {
  const p = await pendientesPanel(prisma, rol, AHORA);
  return { revision: p.verificacionesEnRevision, incidencias: p.verificacionesIncidencias };
};

it("los umbrales son los del encargo (30 días de menores)", () => {
  expect(VERIFICACION_PANEL_MENORES_DIAS).toBe(DIAS_MENORES);
});

describe("en revisión", () => {
  it("una fila EN_REVISION → 1; purgarla → 0", async () => {
    const f = await fila({ estado: "EN_REVISION" });
    expect((await cifras()).revision).toBe(1);
    await prisma.verificacionIdentidad.update({ where: { id: f.id }, data: { purgadaEn: AHORA } });
    expect((await cifras()).revision).toBe(0);
  });

  it("REENVIADA también cuenta; aprobada o en curso, no", async () => {
    await fila({ estado: "REENVIADA" });
    await fila({ estado: "APROBADA", purgadaEn: AHORA });
    await fila({ estado: "EN_CURSO" });
    expect((await cifras()).revision).toBe(1);
  });
});

describe("incidencias, con sus cortes", () => {
  it("atascada: más vieja que caducidad + margen cuenta; un minuto más joven, no", async () => {
    await fila({ estado: "EN_CURSO", creadaEn: hace(CORTE_ATASCADA - MIN) });
    expect((await cifras()).incidencias).toBe(0);
    await fila({ estado: "CREADA", creadaEn: hace(CORTE_ATASCADA + MIN) });
    expect((await cifras()).incidencias).toBe(1);
  });

  it("final sin borrar en Didit: pasado el margen cuenta; antes, o ya borrada, no", async () => {
    await fila({ estado: "RECHAZADA", estadoEn: hace(CORTE_SIN_BORRAR - MIN) });
    await fila({
      estado: "APROBADA",
      estadoEn: hace(CORTE_SIN_BORRAR + MIN),
      purgadaEn: hace(MIN),
    });
    expect((await cifras()).incidencias).toBe(0);
    await fila({ estado: "CADUCADA", estadoEn: hace(CORTE_SIN_BORRAR + MIN) });
    expect((await cifras()).incidencias).toBe(1);
  });

  it("menor: marcada dentro de la ventana cuenta (aunque esté borrada); fuera, no", async () => {
    const vieja = await crearUsuario(prisma, { username: "menor_vieja" });
    await prisma.user.update({
      where: { id: vieja },
      data: { identidadMenorEn: hace((DIAS_MENORES + 1) * DIA) },
    });
    await fila({ estado: "APROBADA", userId: vieja, purgadaEn: hace(DIA) });
    expect((await cifras()).incidencias).toBe(0);

    const reciente = await crearUsuario(prisma, { username: "menor_reciente" });
    await prisma.user.update({
      where: { id: reciente },
      data: { identidadMenorEn: hace((DIAS_MENORES - 1) * DIA) },
    });
    await fila({ estado: "APROBADA", userId: reciente, purgadaEn: hace(DIA) });
    expect((await cifras()).incidencias).toBe(1);
  });

  it("una fila que es incidencia por dos motivos cuenta UNA vez, como sale en la lista", async () => {
    await prisma.user.update({ where: { id: userId }, data: { identidadMenorEn: hace(DIA) } });
    // Menor reciente Y sin borrar en Didit desde hace dos horas.
    await fila({ estado: "APROBADA", estadoEn: hace(2 * 60 * MIN) });
    expect((await cifras()).incidencias).toBe(1);
    const lista = await listarVerificaciones(prisma, { filtro: "INCIDENCIAS", ahora: AHORA });
    expect(lista.items).toHaveLength(1);
    expect(lista.items[0]?.menor).toBe(true);
  });
});

describe("la cifra es la lista", () => {
  it("cada contador coincide con las filas de su pestaña", async () => {
    await fila({ estado: "EN_REVISION" });
    await fila({ estado: "REENVIADA" });
    await fila({ estado: "EN_CURSO", creadaEn: hace(CORTE_ATASCADA + MIN) });
    await fila({ estado: "APROBADA", purgadaEn: AHORA });
    const c = await cifras();
    const revision = await listarVerificaciones(prisma, { filtro: "REVISION", ahora: AHORA });
    const incid = await listarVerificaciones(prisma, { filtro: "INCIDENCIAS", ahora: AHORA });
    const todas = await listarVerificaciones(prisma, { filtro: "TODAS", ahora: AHORA });
    expect(c).toEqual({ revision: 2, incidencias: 1 });
    expect(revision.items).toHaveLength(c.revision);
    expect(incid.items).toHaveLength(c.incidencias);
    expect(todas.items).toHaveLength(4);
    expect(await contarVerificaciones(prisma, "TODAS", AHORA)).toBe(4);
  });

  it("una cuenta borrada sale sin alias ni ficha", async () => {
    await fila({ estado: "EN_REVISION" });
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: AHORA } });
    const lista = await listarVerificaciones(prisma, { filtro: "REVISION", ahora: AHORA });
    expect(lista.items[0]?.persona).toBeNull();
  });
});

describe("solo el admin", () => {
  it("a un moderador no se le cuenta nada", async () => {
    await fila({ estado: "EN_REVISION" });
    await fila({ estado: "CREADA", creadaEn: hace(CORTE_ATASCADA + MIN) });
    expect(await cifras("ADMIN")).toEqual({ revision: 1, incidencias: 1 });
    expect(await cifras("MODERATOR")).toEqual({ revision: 0, incidencias: 0 });
    expect(await cifras("USER")).toEqual({ revision: 0, incidencias: 0 });
  });
});

describe("sin PII", () => {
  /** Todas las claves del `select`, también las anidadas. */
  function claves(o: object): string[] {
    return Object.entries(o).flatMap(([k, v]) =>
      v && typeof v === "object" ? [k, ...claves(v as object)] : [k],
    );
  }

  it("la consulta de la lista no lee el nombre verificado ni el correo", () => {
    const todas = claves(SELECT_LISTA);
    expect(todas).not.toContain("nombreVerificadoCifrado");
    expect(todas).not.toContain("email");
    expect(todas).not.toContain("emailPendiente");
    // De la persona, lo justo para el enlace y la marca de menor.
    expect(Object.keys(SELECT_LISTA.user.select).sort()).toEqual([
      "deletedAt",
      "id",
      "identidadMenorEn",
      "username",
    ]);
  });
});

describe("keyset", () => {
  it("las páginas no se solapan ni se saltan filas, también con el mismo milisegundo", async () => {
    const total = VERIFICACION_PANEL_PAGINA + 5;
    const mismoMs = hace(3 * MIN);
    for (let i = 0; i < total; i++) {
      // La mitad comparte instante: el desempate por id es el que las separa.
      await fila({ estado: "APROBADA", creadaEn: i % 2 ? mismoMs : hace((i + 10) * MIN) });
    }
    const p1 = await listarVerificaciones(prisma, { filtro: "TODAS", ahora: AHORA });
    expect(p1.items).toHaveLength(VERIFICACION_PANEL_PAGINA);
    expect(p1.proximoCursor).not.toBeNull();
    const p2 = await listarVerificaciones(prisma, {
      filtro: "TODAS",
      cursor: p1.proximoCursor,
      ahora: AHORA,
    });
    expect(p2.items).toHaveLength(5);
    expect(p2.proximoCursor).toBeNull();
    const ids = [...p1.items, ...p2.items].map((v) => v.id);
    expect(new Set(ids).size).toBe(total);
  });
});

describe("las decididas de ayer (resumen diario)", () => {
  it("cuenta aprobadas y rechazadas por cuándo llegaron a ese estado, sin las de menores", async () => {
    const ventana = { gte: hace(DIA), lt: AHORA };
    await fila({ estado: "APROBADA", estadoEn: hace(2 * 60 * MIN) });
    await fila({ estado: "RECHAZADA", estadoEn: hace(3 * 60 * MIN) });
    await fila({ estado: "RECHAZADA", estadoEn: hace(2 * DIA) });
    const menor = await crearUsuario(prisma, { username: "menor_ayer" });
    await prisma.user.update({ where: { id: menor }, data: { identidadMenorEn: hace(MIN) } });
    await fila({ estado: "APROBADA", userId: menor, estadoEn: hace(60 * MIN) });
    expect(await decididasEnVentana(prisma, ventana)).toEqual({ aprobadas: 1, rechazadas: 1 });
  });
});
