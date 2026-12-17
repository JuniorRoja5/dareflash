/**
 * LA EXPORTACIÓN A CSV — datos de pago que salen del servidor en un fichero.
 *
 * ┌─ POR QUÉ ESTE FICHERO ES EL MÁS ESTRICTO DE LA PIEZA ────────────────────────────────────────┐
 * │ Un CSV se descarga, se reenvía y se olvida. Desde la PCI el de retiradas lleva el destino     │
 * │ como PAÍS, MONEDA y PISTA («····1332»), nunca el identificador entero (IBAN, CLABE, número de │
 * │ cuenta), y el titular solo si la cuenta existe; una borrada es «Cuenta eliminada», nunca su   │
 * │ sello `del_…`. Lo que se fija no es que funcione: es quién NO pasa, qué NO sale y qué queda   │
 * │ escrito cuando pasa.                                                                          │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 *  - SOLO ADMIN. Un moderador y un usuario, 403 — y sin fichero.
 *  - CADA EXPORTACIÓN DEJA SU LÍNEA en el `AuditLog`, con qué y cuántas filas. Un fichero con cien
 *    IBANes tiene que poder rastrearse hasta la persona que lo pidió.
 *  - NINGÚN IDENTIFICADOR COMPLETO en el fichero, de ninguna forma de cuenta; ni en la traza.
 *  - EL ESCAPADO AGUANTA una coma y una comilla en un nombre o en un motivo.
 *
 * Para romperlo a propósito: quitar el `requireRole` (rojo), escribir la traza después de la
 * respuesta (rojo: el caso del 403 que no debe dejar línea), meter el destino en el `metadata`
 * del AuditLog (rojo), o volver a escribir el identificador en vez de la pista (rojo).
 */
import { falso } from "./helpers/valores-falsos";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { EXPORT_ANTIGUEDAD_MAX_DIAS } from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  user: {
    userId: "",
    sessionId: "s1",
    role: "ADMIN" as "ADMIN" | "MODERATOR" | "USER",
    emailVerified: new Date() as Date | null,
  },
}));

vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  env: { PAGOS_SECRET: "e".repeat(40), AUTH_SECRET: falso("auth-secret-export") },
}));
vi.mock("@/server/auth/mutating-route", () => ({
  mutatingRoute:
    (handler: (req: Request, ctx: unknown, rc: unknown) => Promise<Response>) =>
    (req: Request, rc: unknown) =>
      handler(req, { user: H.user, env: {}, prisma: H.prisma }, rc),
}));
vi.mock("@/server/auth/current-user", () => ({
  getCurrentUser: async () => (H.user.userId ? H.user : null),
}));

import { POST as exportar } from "../src/app/api/panel/monedero/export/route";
import { cifrarDatoDePago } from "../src/server/security/cifrado-pagos";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

let prisma: PrismaClient;
let duenyo: string;

const IBAN = "ES9121000418450200051332";
/** Un nombre con COMA y COMILLA: los dos caracteres que parten un CSV mal escapado. */
const TITULAR = 'Ruiz, Marta "la jefa"';

beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  H.user.userId = await crearUsuario(prisma, { username: "la_admin" });
  H.user.role = "ADMIN";
  duenyo = await crearUsuario(prisma, { username: "la_cobradora" });
});

/**
 * El rango es OBLIGATORIO desde la pieza de mantenimiento. Los casos que no van de rangos usan el
 * preset de "último mes" (las filas de la fixture se crean ahora, así que entran); los que SÍ van
 * de rangos pasan el suyo. Se mezcla aquí y no en cada llamada para que el fichero siga leyéndose
 * sobre lo que cada caso prueba.
 */
const pedir = (cuerpo: unknown): Promise<Response> => {
  const body =
    cuerpo && typeof cuerpo === "object" ? { preset: "mes", ...(cuerpo as object) } : cuerpo;
  return exportar(
    new Request("http://test/api/panel/monedero/export", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://test" },
      body: JSON.stringify(body),
    }),
    undefined,
  );
};

/** Una retirada con un IBAN de antes de Wise (v1), como las dejó la migración. */
async function unaRetirada(): Promise<void> {
  await prisma.withdrawal.create({
    data: {
      id: "w-1",
      userId: duenyo,
      amountCents: 7500,
      currency: "USD",
      status: "PENDING",
      metodo: "BANK",
      datosPago: cifrarDatoDePago(JSON.stringify({ iban: IBAN, titular: TITULAR })),
      pista: "1332",
      idempotencyKey: "k-1",
    },
  });
}

/** Una con una cuenta de Wise de México (CLABE), con la forma que deja `prepararCuenta`. */
const CLABE = "032180000118359719";
async function unaRetiradaMx(): Promise<void> {
  await prisma.withdrawal.create({
    data: {
      id: "w-mx",
      userId: duenyo,
      amountCents: 6000,
      currency: "USD",
      status: "PAID",
      metodo: "BANK",
      datosPago: cifrarDatoDePago(
        JSON.stringify({
          v: 2,
          pais: "MX",
          moneda: "MXN",
          tipo: "mexican",
          tituloTipo: "CLABE",
          campos: [{ clave: "clabe", etiqueta: "CLABE", valor: CLABE }],
          direccion: [{ clave: "address.city", etiqueta: "Ciudad", valor: "Monterrey" }],
          titular: "Marta Ruiz",
        }),
      ),
      pista: CLABE.slice(-4),
      paisCobro: "MX",
      monedaCobro: "MXN",
      tipoCuenta: "mexican",
      idempotencyKey: "k-mx",
    },
  });
}

async function unAjuste(nota: string): Promise<void> {
  await prisma.auditLog.create({
    data: {
      actorId: H.user.userId,
      action: "WALLET_ADJUST",
      targetType: "USER",
      targetId: duenyo,
      metadata: { deltaCents: 2500, antes: 0, despues: 2500, nota },
    },
  });
}

describe("quién puede exportar", () => {
  it("el administrador, sí", async () => {
    await unaRetirada();
    const res = await pedir({ tipo: "retiradas" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="monedero-retiradas_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    // Un CSV con IBANes no se guarda en ninguna caché.
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  for (const rol of ["MODERATOR", "USER"] as const) {
    it(`un ${rol} no: son datos de pago en claro`, async () => {
      await unaRetirada();
      H.user.role = rol;

      const res = await pedir({ tipo: "retiradas" });

      expect(res.status).toBe(403);
      expect(await res.text(), "el 403 devolvió datos").not.toContain(IBAN);
      // Y NO deja línea de auditoría: no hubo exportación que auditar, y una traza de algo que no
      // ocurrió ensucia justo el registro que tiene que ser fiable.
      expect(await prisma.auditLog.count({ where: { action: "WALLET_EXPORT" } })).toBe(0);
    });
  }

  it("y una exportación que no existe se rechaza con 400", async () => {
    for (const cuerpo of [{ tipo: "usuarios" }, { tipo: "" }, {}, null]) {
      expect((await pedir(cuerpo)).status, JSON.stringify(cuerpo)).toBe(400);
    }
    expect(await prisma.auditLog.count({ where: { action: "WALLET_EXPORT" } })).toBe(0);
  });
});

describe("el CSV de retiradas", () => {
  it("lleva país, moneda y pista, NUNCA el identificador completo (PCI)", async () => {
    await unaRetirada();
    await unaRetiradaMx();
    const csv = await (await pedir({ tipo: "retiradas" })).text();

    expect(csv, "el IBAN completo está en el CSV").not.toContain(IBAN);
    expect(csv).not.toContain("2100 0418");
    expect(csv, "la CLABE completa está en el CSV").not.toContain(CLABE);
    expect(csv, "sale la dirección").not.toContain("Monterrey");
    expect(csv, "sigue cifrado").not.toContain("v1:");
    const lineas = csv.trim().split("\r\n");
    expect(lineas[0]).toContain("pais,moneda_cobro,cuenta,titular");
    // El IBAN antiguo: su país sale del IBAN y no tiene moneda de cobro.
    expect(lineas.find((l) => l.startsWith("w-1,"))).toContain(",ES,,····1332,");
    expect(lineas.find((l) => l.startsWith("w-mx,"))).toContain(",MX,MXN,····9719,Marta Ruiz,");
    expect(csv).toContain("la_cobradora");
  });

  it("una cuenta borrada: «Cuenta eliminada», sin su sello ni el titular escrito", async () => {
    await unaRetirada();
    await prisma.user.update({
      where: { id: duenyo },
      data: { deletedAt: new Date(), username: "del_csvcuenta", displayName: null, email: null },
    });
    const csv = await (await pedir({ tipo: "retiradas" })).text();

    expect(csv).toContain("Cuenta eliminada");
    expect(csv, "el sello de la baja está en el CSV").not.toContain("del_csvcuenta");
    expect(csv, "el titular de una cuenta borrada está en el CSV").not.toContain("la jefa");
    expect(csv).toContain("····1332");
  });

  it("PDC: sin `datosPago` (la baja lo borra), país y moneda de sus copias, y sin «ilegible»", async () => {
    await unaRetiradaMx();
    await prisma.user.update({
      where: { id: duenyo },
      data: { deletedAt: new Date(), username: "del_csvsindatos", displayName: null, email: null },
    });
    await prisma.withdrawal.update({ where: { id: "w-mx" }, data: { datosPago: null } });
    const csv = await (await pedir({ tipo: "retiradas" })).text();
    const fila = csv
      .trim()
      .split("\r\n")
      .find((l) => l.startsWith("w-mx,"));
    expect(fila).toContain(",MX,MXN,····9719,,");
    expect(csv).not.toContain("no se ha podido descifrar");
    expect(csv).not.toContain("Marta Ruiz");
  });

  it("y el escapado aguanta una coma y una comilla en el nombre", async () => {
    await unaRetirada();
    const csv = await (await pedir({ tipo: "retiradas" })).text();

    // La comilla DUPLICADA es la marca de que se escapó como manda RFC 4180.
    expect(csv).toContain('""la jefa""');
    expect(csv, "se escapó como JSON, no como CSV").not.toContain('\\"');
    // Y la fila sigue teniendo las columnas que dice la cabecera: si la coma hubiera partido el
    // campo, esta fila tendría una de más.
    const lineas = csv.trim().split("\r\n");
    expect(lineas).toHaveLength(2);
    expect(contarCampos(lineas[1]!)).toBe(contarCampos(lineas[0]!));
  });

  it("empieza por el BOM, o Excel destroza los acentos", async () => {
    // SE MIRAN LOS BYTES, no el texto: `Response.text()` se COME el BOM por especificación (el
    // decodificador lo quita), así que un `charCodeAt(0)` sobre el texto dice que no está —y diría
    // lo mismo si de verdad faltara—. Un caso que no puede distinguir los dos estados no vale.
    await unaRetirada();
    const bytes = new Uint8Array(await (await pedir({ tipo: "retiradas" })).arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]], "falta el BOM de UTF-8").toEqual([0xef, 0xbb, 0xbf]);
  });

  it("sin retiradas devuelve la cabecera, no un fichero roto", async () => {
    const csv = await (await pedir({ tipo: "retiradas" })).text();
    expect(csv).toContain("cuenta");
    expect(csv.trim().split("\r\n")).toHaveLength(1);
  });
});

describe("el CSV de ajustes", () => {
  it("lleva quién, a quién, cuánto y el motivo", async () => {
    await unAjuste("Premio que no entró, del reto de octubre");
    const csv = await (await pedir({ tipo: "ajustes" })).text();

    expect(csv).toContain("la_admin");
    expect(csv).toContain("la_cobradora");
    expect(csv).toContain("25.00");
    expect(csv).toContain("Premio que no entró");
  });

  it("y un motivo con coma no parte la fila", async () => {
    await unAjuste('Devolución, acordada con soporte: dijo "vale"');
    const csv = await (await pedir({ tipo: "ajustes" })).text();
    const lineas = csv.trim().split("\r\n");
    expect(lineas).toHaveLength(2);
    expect(contarCampos(lineas[1]!)).toBe(contarCampos(lineas[0]!));
  });

  it("a una cuenta borrada: «Cuenta eliminada», sin su sello", async () => {
    await unAjuste("ajuste antes de la baja");
    await prisma.user.update({
      where: { id: duenyo },
      data: { deletedAt: new Date(), username: "del_csvajuste", displayName: null, email: null },
    });
    const csv = await (await pedir({ tipo: "ajustes" })).text();
    expect(csv).toContain("la_admin,Cuenta eliminada,");
    expect(csv).not.toContain("del_csvajuste");
  });

  it("NO lleva datos de pago: un ajuste no tiene destino", async () => {
    await unaRetirada();
    await unAjuste("sin iban aquí");
    const csv = await (await pedir({ tipo: "ajustes" })).text();
    expect(csv).not.toContain(IBAN);
  });
});

describe("la traza de la exportación", () => {
  it("cada descarga deja su línea, con el tipo y cuántas filas", async () => {
    await unaRetirada();
    await pedir({ tipo: "retiradas" });

    const linea = await prisma.auditLog.findFirstOrThrow({ where: { action: "WALLET_EXPORT" } });
    expect(linea.actorId, "no consta quién exportó").toBe(H.user.userId);
    expect(linea.metadata).toMatchObject({ tipo: "retiradas", filas: 1, truncada: false });
  });

  it("dos descargas, dos líneas: cada salida de datos es un evento", async () => {
    await unaRetirada();
    await pedir({ tipo: "retiradas" });
    await pedir({ tipo: "ajustes" });
    expect(await prisma.auditLog.count({ where: { action: "WALLET_EXPORT" } })).toBe(2);
  });

  it("y los DATOS NO entran en la traza, ni el IBAN ni cifrado", async () => {
    // Un `AuditLog` se lee, se exporta y se copia: un IBAN dentro sería la fuga por la puerta de
    // atrás, justo en la tabla que existe para poder enseñarla.
    await unaRetirada();
    await pedir({ tipo: "retiradas" });
    const linea = await prisma.auditLog.findFirstOrThrow({ where: { action: "WALLET_EXPORT" } });
    const crudo = JSON.stringify(linea);
    expect(crudo).not.toContain(IBAN);
    expect(crudo).not.toContain("la jefa");
    expect(crudo).not.toMatch(/v1:|datosPago/);
  });
});

/**
 * EL RANGO DE FECHAS, que lo elige quien exporta.
 *
 * ┌─ POR QUÉ ESTO NO ES COMODIDAD ──────────────────────────────────────────────────────────────┐
 * │ Antes el CSV bajaba SIEMPRE todo (hasta el tope) y el admin recortaba en la hoja. Eso es     │
 * │ sacar un año de IBANes del servidor para cuadrar un mes: cada fila que sale es una fila que  │
 * │ alguien tiene que custodiar. Y el filtro va EN EL `where`, no recortando después —recortar   │
 * │ después ya ha leído las filas, y aquí leer significa DESCIFRAR—.                              │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */
describe("el rango de la exportación", () => {
  /** Una retirada con una fecha concreta: el `createdAt` lo pone la base, así que se reescribe. */
  async function retiradaDeHace(dias: number, id: string): Promise<void> {
    await prisma.withdrawal.create({
      data: {
        id,
        userId: duenyo,
        amountCents: 1000,
        currency: "USD",
        status: "PENDING",
        metodo: "BANK",
        datosPago: cifrarDatoDePago(JSON.stringify({ iban: IBAN, titular: `T-${id}` })),
        pista: "1332",
        idempotencyKey: `k-${id}`,
        createdAt: new Date(Date.now() - dias * 86_400_000),
      },
    });
  }

  it("el preset «último mes» NO incluye una fila de hace dos meses", async () => {
    await retiradaDeHace(3, "w-reciente");
    await retiradaDeHace(62, "w-vieja");

    const csv = await (await pedir({ tipo: "retiradas", preset: "mes" })).text();

    expect(csv).toContain("T-w-reciente");
    expect(csv, "el preset no filtró: se exportó una fila de hace dos meses").not.toContain(
      "T-w-vieja",
    );
  });

  it("y «último año» sí la incluye: el rango es lo que cambia, no el fichero", async () => {
    await retiradaDeHace(3, "w-reciente");
    await retiradaDeHace(62, "w-vieja");

    const csv = await (await pedir({ tipo: "retiradas", preset: "ano" })).text();

    expect(csv).toContain("T-w-reciente");
    expect(csv).toContain("T-w-vieja");
  });

  it("un rango a mano exporta EXACTAMENTE lo que cae dentro, con los dos extremos", async () => {
    // Una fila justo en cada borde: el día `desde` y el día `hasta` entran los dos. Si el `hasta`
    // fuera exclusivo, la del último día se quedaría fuera y nadie lo notaría hasta la factura.
    await retiradaDeHace(10, "w-dentro-1");
    await retiradaDeHace(5, "w-dentro-2");
    await retiradaDeHace(20, "w-fuera-antes");
    await retiradaDeHace(1, "w-fuera-despues");

    const dia = (atras: number): string =>
      new Date(Date.now() - atras * 86_400_000).toISOString().slice(0, 10);

    const csv = await (
      await pedir({ tipo: "retiradas", preset: "custom", desde: dia(10), hasta: dia(5) })
    ).text();

    expect(csv).toContain("T-w-dentro-1");
    expect(csv).toContain("T-w-dentro-2");
    expect(csv).not.toContain("T-w-fuera-antes");
    expect(csv).not.toContain("T-w-fuera-despues");
  });

  it("TOPE DE ANTIGÜEDAD: un rango a mano desde 2001 NO saca una fila más vieja que el tope", async () => {
    // El rango «Personalizado» aceptaba cualquier `desde`: bajaba toda la historia de IBANes. La
    // fila de dentro del tope sí sale (se recorta, no se rechaza); la de fuera, no.
    await retiradaDeHace(EXPORT_ANTIGUEDAD_MAX_DIAS - 10, "w-dentro-del-tope");
    await retiradaDeHace(EXPORT_ANTIGUEDAD_MAX_DIAS + 10, "w-mas-vieja-que-el-tope");
    const hoy = new Date().toISOString().slice(0, 10);

    const res = await pedir({
      tipo: "retiradas",
      preset: "custom",
      desde: "2001-01-01",
      hasta: hoy,
    });
    const csv = await res.text();

    expect(csv).toContain("T-w-dentro-del-tope");
    expect(csv, "salió una retirada más vieja que el tope").not.toContain(
      "T-w-mas-vieja-que-el-tope",
    );
    // Y la traza dice el rango que salió de verdad, no el que se pidió.
    const linea = await prisma.auditLog.findFirstOrThrow({ where: { action: "WALLET_EXPORT" } });
    const desde = new Date((linea.metadata as Record<string, string>)["desde"] ?? "");
    expect(Date.now() - desde.getTime()).toBeLessThanOrEqual(
      EXPORT_ANTIGUEDAD_MAX_DIAS * 86_400_000 + 60_000,
    );
    // EL NOMBRE DEL FICHERO, también el recortado: el mismo día que dice la traza, nunca el 2001
    // que se pidió. Un nombre con 2001 haría creer que el fichero lleva toda la historia.
    const nombre = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
    expect(nombre).toBe(`monedero-retiradas_${desde.toISOString().slice(0, 10)}_${hoy}.csv`);
    expect(nombre).not.toContain("2001-01-01");
  });

  it("desde > hasta se RECHAZA, con copy humano y sin tocar nada", async () => {
    await unaRetirada();

    const res = await pedir({
      tipo: "retiradas",
      preset: "custom",
      desde: "2026-03-31",
      hasta: "2026-03-01",
    });

    expect(res.status).toBe(400);
    const cuerpo = (await res.json()) as { error?: { message?: string } };
    expect(cuerpo.error?.message, "el error no dice QUÉ está mal").toMatch(
      /posterior|dale la vuelta/i,
    );
    // NI UNA LÍNEA DE AUDITORÍA: no hubo exportación. Y sobre todo, no se descifró ningún IBAN
    // para descubrir después que el rango estaba al revés.
    expect(await prisma.auditLog.count({ where: { action: "WALLET_EXPORT" } })).toBe(0);
  });

  it("una fecha que no existe también se rechaza (y no se «corrige» sola)", async () => {
    // `new Date("2026-02-31")` no lanza: devuelve el 3 de marzo. Un rango silenciosamente
    // distinto del que se pidió es peor que un error.
    for (const custom of [
      { desde: "2026-02-31", hasta: "2026-03-05" },
      { desde: "ayer", hasta: "2026-03-05" },
      { desde: "2026-03-01" }, // falta `hasta`
    ]) {
      const res = await pedir({ tipo: "retiradas", preset: "custom", ...custom });
      expect(res.status, JSON.stringify(custom)).toBe(400);
    }
    expect(await prisma.auditLog.count({ where: { action: "WALLET_EXPORT" } })).toBe(0);
  });

  it("y la traza guarda el RANGO, no solo cuántas filas salieron", async () => {
    // Sin el rango, dos líneas de 40 filas pueden ser dos meses distintos y la auditoría no sabe
    // cuál se llevó cada uno — que es justo para lo que existe.
    await unaRetirada();
    await pedir({ tipo: "retiradas", preset: "3meses" });

    const linea = await prisma.auditLog.findFirstOrThrow({ where: { action: "WALLET_EXPORT" } });
    const meta = linea.metadata as Record<string, unknown>;
    expect(meta["preset"]).toBe("3meses");
    expect(typeof meta["desde"]).toBe("string");
    expect(typeof meta["hasta"]).toBe("string");
    expect(new Date(meta["desde"] as string).getTime()).toBeLessThan(
      new Date(meta["hasta"] as string).getTime(),
    );
  });

  it("sin preset NO se exporta: el rango no tiene un defecto silencioso de «todo»", async () => {
    // Si faltara y cayera a "todo", la pieza no serviría de nada: el camino que baja el año entero
    // seguiría existiendo, solo que sin decirlo.
    await unaRetirada();
    const res = await exportar(
      new Request("http://test/api/panel/monedero/export", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://test" },
        body: JSON.stringify({ tipo: "retiradas" }),
      }),
      undefined,
    );
    expect(res.status).toBe(400);
    expect(await prisma.auditLog.count({ where: { action: "WALLET_EXPORT" } })).toBe(0);
  });
});

/** Cuenta campos de una línea CSV respetando las comillas. Si no, la coma de dentro cuenta. */
function contarCampos(linea: string): number {
  let campos = 1;
  let dentro = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (c === '"') dentro = !dentro;
    else if (c === "," && !dentro) campos += 1;
  }
  return campos;
}
