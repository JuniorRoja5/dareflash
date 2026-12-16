/**
 * Crear/publicar retos (M5). Con dientes:
 *  - SCHEMA (Zod puro): categoría inválida, cierre <= apertura, cierre en el pasado, ganadores < 1,
 *    premio negativo o 0 (PDC), título corto -> rechazados; y no se publica un borrador sin premio.
 *  - CREACIÓN (BD): queda DRAFT, publicCode único (8), slug del título, createdById = admin.
 *  - VISIBILIDAD (BD): buscarRetos NO lo encuentra en DRAFT; tras publicar SÍ. Publicar es idempotente.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import { buscarRetos } from "../src/server/services/buscar";
import {
  crearRetoAdmin,
  crearRetoSchema,
  editarRetoAdmin,
  listarRetosAdmin,
  publicarReto,
} from "../src/server/services/retos-admin";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

const NOW = new Date("2026-08-20T00:00:00.000Z");

function baseInput(over: Record<string, unknown> = {}) {
  return {
    title: "Salto mortal en caja",
    category: "fitness",
    prizeAmountCents: 2000,
    startsAt: "2026-08-21T00:00:00.000Z",
    deadline: "2026-08-28T00:00:00.000Z",
    winnersCount: 1,
    ...over,
  };
}

describe("crearRetoSchema (dominio)", () => {
  const schema = crearRetoSchema(NOW);

  it("acepta un input válido y normaliza opcionales vacíos a null", () => {
    const r = schema.safeParse(baseInput({ description: "", rules: "  " }));
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.description).toBeNull();
      expect(r.data.rules).toBeNull();
      // el `status` NO es un campo del schema (la creación es siempre DRAFT en el servicio):
      expect("status" in r.data).toBe(false);
    }
  });

  it("rechaza categoría fuera de la lista", () => {
    expect(schema.safeParse(baseInput({ category: "inexistente" })).success).toBe(false);
  });

  it("rechaza cierre <= apertura", () => {
    expect(schema.safeParse(baseInput({ deadline: "2026-08-21T00:00:00.000Z" })).success).toBe(
      false,
    ); // igual a apertura
    expect(schema.safeParse(baseInput({ deadline: "2026-08-20T12:00:00.000Z" })).success).toBe(
      false,
    ); // antes
  });

  it("rechaza cierre en el pasado (respecto a now)", () => {
    expect(
      schema.safeParse(
        baseInput({ startsAt: "2026-08-10T00:00:00.000Z", deadline: "2026-08-15T00:00:00.000Z" }),
      ).success,
    ).toBe(false);
  });

  it("rechaza ganadores < 1, premio negativo y título corto", () => {
    expect(schema.safeParse(baseInput({ winnersCount: 0 })).success).toBe(false);
    expect(schema.safeParse(baseInput({ prizeAmountCents: -1 })).success).toBe(false);
    expect(schema.safeParse(baseInput({ title: "ab" })).success).toBe(false);
  });

  // PDC (16 dic): un reto NO puede tener premio 0, tampoco el del admin. La misma regla y la misma
  // frase que la propuesta de una empresa (`lib/reto-premio`, dentro de `camposDeReto`).
  it("rechaza el premio 0, con la frase de la regla y en su campo", () => {
    expect(schema.safeParse(baseInput({ prizeAmountCents: 1 })).success).toBe(true);
    const r = schema.safeParse(baseInput({ prizeAmountCents: 0 }));
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([
      ["prizeAmountCents", "El premio tiene que ser mayor que cero."],
    ]);
  });
});

describe("crearRetoAdmin + publicarReto (BD)", () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = createTestPrisma();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
  });

  async function crearRetoValido(adminId: string) {
    const datos = crearRetoSchema(NOW).parse(baseInput());
    return crearRetoAdmin(prisma, adminId, datos);
  }

  it("crea el reto como DRAFT, con publicCode (8) y slug del título, createdById = admin", async () => {
    const admin = await crearUsuario(prisma, { username: "admin1" });
    const reto = await crearRetoAdmin(prisma, admin, crearRetoSchema(NOW).parse(baseInput()));

    expect(reto.status).toBe("DRAFT");
    expect(reto.publicCode).toHaveLength(8);
    expect(reto.slug).toBe("salto-mortal-en-caja");

    const fila = await prisma.challenge.findUnique({
      where: { id: reto.id },
      select: { createdById: true, status: true, prizeAmountCents: true },
    });
    expect(fila?.createdById).toBe(admin);
    expect(fila?.status).toBe("DRAFT");
  });

  it("DIENTES: un DRAFT NO es buscable; tras publicar SÍ (publicar idempotente)", async () => {
    const admin = await crearUsuario(prisma, { username: "admin2" });
    const reto = await crearRetoValido(admin);

    // DRAFT -> buscarRetos (filtra PUBLISHED) NO lo encuentra.
    const antes = await buscarRetos(prisma, "salto", null);
    expect(antes.items.map((r) => r.id)).not.toContain(reto.id);

    // Publicar: DRAFT -> PUBLISHED. SE LE PASA `NOW`, el mismo instante con el que se validó la
    // creación: la fixture cierra el 28/08/2026, así que contra el reloj REAL el candado nuevo la
    // rechazaría —con razón— y el caso dejaría de probar lo que dice probar.
    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({ estado: "publicado" });

    const despues = await buscarRetos(prisma, "salto", null);
    expect(despues.items.map((r) => r.id)).toContain(reto.id);

    // Idempotente: volver a publicar no cambia nada.
    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({ estado: "sin_cambios" });
  });

  /**
   * EL CANDADO QUE FALTABA: no se publica un reto cuyo cierre ya pasó.
   *
   * ┌─ POR QUÉ ES CARO SIN ESTO ──────────────────────────────────────────────────────────────┐
   * │ Crear valida que el cierre esté en el futuro, pero esa comprobación es de un INSTANTE y   │
   * │ caduca: el borrador se queda ahí, pasa el rato, se publica, y el barrido de cierre lo     │
   * │ cierra en el siguiente tick. Y eso no tiene vuelta atrás editando (ver `editarRetoAdmin`: │
   * │ no toca `status`), así que el reto queda muerto y hay que rehacerlo entero.                │
   * └───────────────────────────────────────────────────────────────────────────────────────────┘
   *
   * Para romperlo: quitar la comprobación de `deadline` en `publicarReto` (rojo en el primero).
   */
  it("NO publica un reto cuyo cierre ya pasó, y lo dice", async () => {
    const admin = await crearUsuario(prisma, { username: "adminvenc" });
    const reto = await crearRetoValido(admin);
    // El cierre se mueve al pasado POR DETRÁS, que es lo que hace el reloj mientras el borrador
    // espera: el schema no deja crearlo así, pero sí llegar a estarlo.
    await prisma.challenge.update({
      where: { id: reto.id },
      data: { deadline: new Date(NOW.getTime() - 60_000) },
    });

    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({
      estado: "rechazado",
      motivo: "CIERRE_PASADO",
    });

    // Y NO lo ha tocado: sigue siendo un borrador que se puede arreglar editando las fechas.
    const fila = await prisma.challenge.findUniqueOrThrow({ where: { id: reto.id } });
    expect(fila.status, "lo publicó igual").toBe("DRAFT");
  });

  /**
   * PDC: NO se publica un borrador sin premio. Crear ya no deja, pero un borrador guardado ANTES de la
   * regla puede tener premio 0 (se siembra por detrás, como el cierre de arriba).
   * Para romperlo: quitar la comprobación de `premioValido` en `publicarReto` Y su `WHERE`.
   */
  it("NO publica un borrador antiguo con premio 0, y lo dice", async () => {
    const admin = await crearUsuario(prisma, { username: "adminsinpremio" });
    const reto = await crearRetoValido(admin);
    await prisma.challenge.update({ where: { id: reto.id }, data: { prizeAmountCents: 0 } });

    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({
      estado: "rechazado",
      motivo: "SIN_PREMIO",
    });
    const fila = await prisma.challenge.findUniqueOrThrow({ where: { id: reto.id } });
    expect(fila.status, "lo publicó igual").toBe("DRAFT");

    // Corregido el premio, se publica.
    await prisma.challenge.update({ where: { id: reto.id }, data: { prizeAmountCents: 500 } });
    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({ estado: "publicado" });
  });

  it("y el candado mira el CIERRE, no la apertura: una apertura pasada publica bien", async () => {
    // Publicar un reto cuya apertura ya pasó es legítimo —abre al instante—, y es el caso normal
    // de "publícalo ya". Si el candado mirara `startsAt`, bloquearía el uso más común.
    const admin = await crearUsuario(prisma, { username: "adminabre" });
    const reto = await crearRetoValido(admin);
    await prisma.challenge.update({
      where: { id: reto.id },
      data: { startsAt: new Date(NOW.getTime() - 86_400_000) },
    });

    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({ estado: "publicado" });
  });

  it("un reto YA publicado con el cierre pasado no se rechaza: no hay nada que publicar", async () => {
    // El rechazo es para la TRANSICIÓN, no un juicio sobre el reto. Si ya está publicado (y el
    // barrido lo habrá cerrado), un segundo clic en Publicar es un no-op, no un error que
    // confunda al admin con un mensaje sobre fechas.
    const admin = await crearUsuario(prisma, { username: "adminpub" });
    const reto = await crearRetoValido(admin);
    await publicarReto(prisma, reto.id, NOW);
    await prisma.challenge.update({
      where: { id: reto.id },
      data: { deadline: new Date(NOW.getTime() - 60_000) },
    });

    expect(await publicarReto(prisma, reto.id, NOW)).toEqual({ estado: "sin_cambios" });
  });

  it("un id inexistente es `sin_cambios`, no un rechazo por fechas", async () => {
    expect(await publicarReto(prisma, "no-existe")).toEqual({ estado: "sin_cambios" });
  });

  it("DIENTES editar: cambia título -> regenera slug, MANTIENE publicCode y status; conserva coverImage", async () => {
    const admin = await crearUsuario(prisma, { username: "admined" });
    const reto = await crearRetoValido(admin);
    // Publica (status PUBLISHED) y pon una portada, para probar que NINGUNO cambia al editar.
    // Con `NOW`, igual que arriba: la fixture cierra en agosto de 2026.
    await publicarReto(prisma, reto.id, NOW);
    await prisma.challenge.update({
      where: { id: reto.id },
      data: { coverImage: "/portadas/x.webp?v=1" },
    });

    const datos = crearRetoSchema(NOW).parse(baseInput({ title: "Otro título distinto" }));
    const editado = await editarRetoAdmin(prisma, reto.id, reto.publicCode, datos);

    expect(editado).not.toBeNull();
    expect(editado!.publicCode).toBe(reto.publicCode); // INVARIANTE: no cambia
    expect(editado!.slug).toBe("otro-titulo-distinto"); // regenerado del nuevo título
    expect(editado!.status).toBe("PUBLISHED"); // editar NO despublica

    const fila = await prisma.challenge.findUnique({
      where: { id: reto.id },
      select: { title: true, status: true, publicCode: true, coverImage: true },
    });
    expect(fila?.title).toBe("Otro título distinto");
    expect(fila?.status).toBe("PUBLISHED");
    expect(fila?.publicCode).toBe(reto.publicCode);
    expect(fila?.coverImage).toBe("/portadas/x.webp?v=1"); // editarRetoAdmin NO toca la portada
  });

  it("editar un id inexistente -> null (el endpoint lo traduce a 404)", async () => {
    const datos = crearRetoSchema(NOW).parse(baseInput());
    expect(await editarRetoAdmin(prisma, "no-existe", "abcd2345", datos)).toBeNull();
  });
});

/**
 * LA LISTA DEL PANEL ESTÁ PAGINADA, y no era así.
 *
 * Antes `listarRetosAdmin` hacía un `findMany` SIN `take`: todos los retos creados nunca, con su
 * descripción y sus reglas, en cada carga del panel. Y sin desempate por id en el orden, así que
 * dos retos del mismo milisegundo —una siembra, un script— bailaban entre dos cargas de la misma
 * página. Las dos cosas se arreglan juntas porque el keyset necesita las dos.
 */
describe("listarRetosAdmin: la lista del panel", () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = createTestPrisma();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
  });

  async function nRetos(n: number): Promise<string[]> {
    const admin = await crearUsuario(prisma, { username: "adminpag" });
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const r = await crearRetoAdmin(
        prisma,
        admin,
        crearRetoSchema(NOW).parse(baseInput({ title: `Reto de prueba numero ${i}` })),
      );
      // Instantes distintos para un orden observable (el `createdAt` lo pone la base al insertar).
      await prisma.challenge.update({
        where: { id: r.id },
        data: { createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)) },
      });
      ids.push(r.id);
    }
    return ids;
  }

  it("trae UNA página, no la tabla entera, y dice si hay más", async () => {
    const ids = await nRetos(5);

    const p1 = await listarRetosAdmin(prisma, { limite: 2 });

    expect(p1.filas).toHaveLength(2);
    expect(p1.filas.map((f) => f.id)).toEqual([ids[4], ids[3]]); // más nuevos primero
    expect(p1.proximoCursor).not.toBeNull();
  });

  it("se recorre entera sin saltarse ni repetir ninguno", async () => {
    const ids = await nRetos(5);

    const vistos: string[] = [];
    let cursor: string | null = null;
    for (let vuelta = 0; vuelta < 10; vuelta += 1) {
      const p: Awaited<ReturnType<typeof listarRetosAdmin>> = await listarRetosAdmin(prisma, {
        cursor,
        limite: 2,
      });
      vistos.push(...p.filas.map((f) => f.id));
      cursor = p.proximoCursor;
      if (!cursor) break;
    }

    expect(vistos).toEqual([...ids].reverse());
    expect(new Set(vistos).size).toBe(5);
  });

  it("borrar el reto del cursor entre dos páginas no descoloca la siguiente", async () => {
    const ids = await nRetos(5);

    const p1 = await listarRetosAdmin(prisma, { limite: 2 });
    // El borrado DURO: el panel no lo ofrece (marca `deletedAt` y conserva la fila como registro),
    // pero es el caso extremo del que la paginación tiene que salir entera igualmente.
    await prisma.challenge.delete({ where: { id: ids[3]! } });

    const p2 = await listarRetosAdmin(prisma, { cursor: p1.proximoCursor, limite: 2 });

    expect(
      p2.filas.map((f) => f.id),
      "la página 2 se ha descolocado",
    ).toEqual([ids[2], ids[1]]);
  });

  it("dos retos del MISMO instante no se saltan ni se duplican", async () => {
    const admin = await crearUsuario(prisma, { username: "adminemp" });
    const mismo = new Date(Date.UTC(2026, 5, 1, 10, 0, 0, 0));
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await crearRetoAdmin(
        prisma,
        admin,
        crearRetoSchema(NOW).parse(baseInput({ title: `Reto empatado numero ${i}` })),
      );
      await prisma.challenge.update({ where: { id: r.id }, data: { createdAt: mismo } });
      ids.push(r.id);
    }

    const p1 = await listarRetosAdmin(prisma, { limite: 2 });
    const p2 = await listarRetosAdmin(prisma, { cursor: p1.proximoCursor, limite: 2 });
    const vistos = [...p1.filas, ...p2.filas].map((f) => f.id);

    expect(vistos, "un empate de fecha se ha saltado o duplicado una fila").toHaveLength(3);
    expect(new Set(vistos)).toEqual(new Set(ids));
  });

  it("y el `createdAt` del cursor NO se cuela en el DTO que baja al cliente", async () => {
    // La lista lo selecciona para construir el cursor. Si el mapeo lo dejara pasar, viajaría al
    // navegador como `Date` dentro de un componente de cliente.
    await nRetos(1);
    const { filas } = await listarRetosAdmin(prisma);
    expect(Object.keys(filas[0]!)).not.toContain("createdAt");
  });
});
