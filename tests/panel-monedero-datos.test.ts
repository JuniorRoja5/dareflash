/**
 * LOS DATOS DE PAGO EN EL PANEL (PQA-1, hallazgos 44 y 51; generalizado en la PCI · paso 5).
 *
 * La app le dice a la persona que «el equipo solo ve sus datos al procesar un cobro suyo», y la lista
 * de retiradas enseñaba TODOS los IBAN completos: también los pagados, los rechazados y los de cuentas
 * borradas. Ahora:
 *
 *  - la lista enseña país, moneda y la pista («ES · EUR · ····1332»), y lo que le falta a una cuenta de
 *    antes de Wise;
 *  - los datos completos (moneda de destino, tipo, campos, titular, dirección e importe) solo salen de
 *    `datosCompletosDeRetirada`, con el cobro EN CURSO (pendiente, aceptado o en proceso) y la cuenta
 *    existente, y cada consulta deja `WITHDRAWAL_IBAN_VIEW` (sin ningún dato);
 *  - una cuenta borrada no enseña nunca los datos ni el titular escrito.
 *
 * EL DIENTE es el HTML de verdad: la página `/panel/monedero` pintada con retiradas sembradas por el
 * camino real (cifradas) no contiene ningún identificador completo —IBAN, CLABE, número de cuenta de
 * EE. UU.—, en ningún estado.
 *
 * Para romperlo: pintar el identificador en vez de la `pista` en `listarRetiradas` (rojo el HTML),
 * quitar el `datosCompletosVisibles` de `datosCompletosDeRetirada` (rojo pagada/borrada), o quitar el
 * `auditLog.create` (rojo el rastro).
 */
import { falso } from "./helpers/valores-falsos";
import type { ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** El enlace de los correos de un cobro resuelto (PQA-1): cualquier origen de prueba. */
const APP_URL_PRUEBA = "https://plataforma.test";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", () => ({
  env: { PAGOS_SECRET: "p".repeat(40), AUTH_SECRET: falso("auth-secret-panel-iban") },
}));

const H = vi.hoisted(() => ({ prisma: null as unknown }));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/app/panel/panel-guard", () => ({
  requireSeccion: async () => ({ userId: "admin", role: "ADMIN" }),
}));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/panel/monedero",
  useSearchParams: () => new URLSearchParams(),
}));

import { DEFAULT_CURRENCY } from "@/config/constants";
import { datosCompletosVisibles } from "@/lib/retirada";
import type { DatosCuenta } from "@/lib/datos-cobro";
import type { PrismaClient } from "../src/generated/prisma/client";
import {
  datosCompletosDeRetirada,
  listarRetiradas,
  transicionarRetirada,
} from "../src/server/services/retirada-admin";
import { solicitarRetirada } from "../src/server/services/retirada";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { resolverServidor } from "./helpers/render-servidor";
import { cuentaDeIban } from "./helpers/cuentas";
import { cifrarDatoDePago } from "../src/server/security/cifrado-pagos";

let prisma: PrismaClient;
let userId: string;
let adminId: string;
let n = 0;

const IBAN_OK = "ES9121000418450200051332";
const BANCO = { metodo: "BANK", iban: IBAN_OK, titular: "Marta Ruiz" } as const;

beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  n = 0;
  userId = await crearUsuario(prisma, { username: "marta_cobra" });
  adminId = await crearUsuario(prisma, { username: "la_admin" });
});

/** Una cuenta de México por CLABE, con la forma que deja `prepararCuenta`. */
const CLABE = "032180000118359719";
const CUENTA_MX: DatosCuenta = {
  v: 2,
  pais: "MX",
  moneda: "MXN",
  tipo: "mexican",
  tituloTipo: "CLABE",
  campos: [{ clave: "clabe", etiqueta: "CLABE", valor: CLABE }],
  direccion: [
    { clave: "address.country", etiqueta: "País", valor: "MX" },
    { clave: "address.city", etiqueta: "Ciudad", valor: "Monterrey" },
    { clave: "address.firstLine", etiqueta: "Dirección", valor: "Av. Juárez 10" },
    { clave: "address.postCode", etiqueta: "Código postal", valor: "64000" },
  ],
  titular: "Marta Ruiz",
};
/** Una de EE. UU. por ACH: ruta, número de cuenta y el tipo elegido en un `select`. */
const CUENTA_US_NUMERO = "8310008577";
const CUENTA_US: DatosCuenta = {
  v: 2,
  pais: "US",
  moneda: "USD",
  tipo: "aba",
  tituloTipo: "ACH",
  campos: [
    { clave: "abartn", etiqueta: "Número de ruta ACH", valor: "026009593" },
    { clave: "accountNumber", etiqueta: "Número de cuenta", valor: CUENTA_US_NUMERO },
    { clave: "accountType", etiqueta: "Tipo de cuenta", valor: "CHECKING", nombre: "Corriente" },
  ],
  direccion: [
    { clave: "address.country", etiqueta: "País", valor: "US" },
    { clave: "address.state", etiqueta: "Estado", valor: "TX", nombre: "Texas" },
    { clave: "address.city", etiqueta: "Ciudad", valor: "Austin" },
    { clave: "address.firstLine", etiqueta: "Dirección", valor: "100 Congress Ave" },
    { clave: "address.postCode", etiqueta: "Código postal", valor: "78701" },
  ],
  titular: "Marta Ruiz",
};

/** Una retirada PENDING por el camino real: saldo por ledger, método guardado (cifrado) y solicitud. */
async function pedir(cents = 7500, cuenta: DatosCuenta = cuentaDeIban(BANCO)): Promise<string> {
  n += 1;
  const { applyWallet } = await import("../src/server/services/ledger");
  await applyWallet(prisma, {
    userId,
    amountCents: cents,
    currency: DEFAULT_CURRENCY,
    entryType: "CREDIT",
    idempotencyKey: `semilla:${userId}:${n}`,
  });
  const { guardarMetodoPago } = await import("../src/server/services/metodos-pago");
  const m = await guardarMetodoPago(prisma, { userId, cuenta });
  expect(m.ok, "la fixture no pudo guardar el método de cobro").toBe(true);
  const r = await solicitarRetirada(prisma, {
    userId,
    importeCents: cents,
    metodoPagoId: m.ok ? m.id : "",
    clave: `7777777${n}-2222-4333-8444-555555555551`,
  });
  expect(r.ok, "la solicitud de prueba no salió").toBe(true);
  return r.retiradaId!;
}

const mover = (id: string, hasta: "APPROVED" | "PROCESSING" | "PAID" | "REJECTED") =>
  transicionarRetirada(prisma, {
    appUrl: APP_URL_PRUEBA,
    retiradaId: id,
    adminId,
    hasta,
    ...(hasta === "REJECTED" ? { motivo: "DATOS_BANCARIOS" } : {}),
  });

/** Borra la cuenta como la deja la baja: `deletedAt`, sin nombre y con un handle anonimizado. */
const borrarCuenta = () =>
  prisma.user.update({
    where: { id: userId },
    data: { deletedAt: new Date(), displayName: null, username: "del_pqa1iban", email: null },
  });

/** La página del panel, pintada de verdad con lo que hay en la base de datos. */
async function html(): Promise<string> {
  const { default: Pagina } = await import("@/app/panel/monedero/page");
  const arbol = await resolverServidor(
    (await Pagina({ searchParams: Promise.resolve({}) })) as ReactNode,
  );
  // Alrededor, lo que pone la app: el formato del layout raíz y los textos del panel.
  const { htmlDelPanel } = await import("./helpers/html-panel");
  return htmlDelPanel(arbol);
}

const vistas = (id: string) =>
  prisma.auditLog.findMany({ where: { action: "WITHDRAWAL_IBAN_VIEW", targetId: id } });

describe("cuándo se ven los datos completos", () => {
  it("solo con el cobro en curso y la cuenta existente", () => {
    expect(datosCompletosVisibles("PENDING", false)).toBe(true);
    expect(datosCompletosVisibles("APPROVED", false)).toBe(true);
    expect(datosCompletosVisibles("PROCESSING", false)).toBe(true);
    expect(datosCompletosVisibles("PAID", false)).toBe(false);
    expect(datosCompletosVisibles("REJECTED", false)).toBe(false);
    expect(datosCompletosVisibles("PENDING", true)).toBe(false);
  });
});

describe("el HTML de la lista (el diente)", () => {
  it("no contiene NINGÚN IBAN completo, en ningún estado; sí su pista", async () => {
    const pendiente = await pedir();
    const aceptada = await pedir();
    await mover(aceptada, "APPROVED");
    const enProceso = await pedir();
    await mover(enProceso, "APPROVED");
    await mover(enProceso, "PROCESSING");
    const pagada = await pedir();
    await mover(pagada, "APPROVED");
    await mover(pagada, "PROCESSING");
    await mover(pagada, "PAID");
    const rechazada = await pedir();
    await mover(rechazada, "REJECTED");
    expect(new Set([pendiente, aceptada, enProceso, pagada, rechazada]).size).toBe(5);

    const h = await html();
    expect(h, "la página se pintó vacía").toContain("Monedero y retiradas");
    expect(h, "un IBAN completo está en el HTML").not.toContain(IBAN_OK);
    // Tampoco troceado en bloques de cuatro (como lo pinta el botón al pedirlo).
    expect(h).not.toContain("2100 0418 4502");
    expect(h.match(/····1332/g)?.length, "falta la pista en alguna fila").toBe(5);
    expect(h).toContain("ES · EUR · ");
    // Tres vivas ofrecen verlo; la pagada y la rechazada, no.
    expect(h.match(/Ver datos para pagar/g)?.length).toBe(3);
  });

  it("tampoco una CLABE de México ni un número de cuenta de EE. UU.; sí país, moneda y pista", async () => {
    await pedir(7500, CUENTA_MX);
    const us = await pedir(7500, CUENTA_US);
    await mover(us, "REJECTED");

    const h = await html();
    expect(h, "la CLABE completa está en el HTML").not.toContain(CLABE);
    expect(h, "el número de cuenta completo está en el HTML").not.toContain(CUENTA_US_NUMERO);
    expect(h).not.toContain("026009593");
    expect(h).toContain("MX · MXN · ");
    expect(h).toContain("····9719");
    expect(h).toContain("US · USD · ");
    expect(h).toContain(`····${CUENTA_US_NUMERO.slice(-4)}`);
  });

  it("una cuenta borrada: ni el número, ni el titular escrito, ni su handle anonimizado", async () => {
    const id = await pedir();
    await mover(id, "REJECTED");
    await borrarCuenta();

    const [fila] = (await listarRetiradas(prisma)).items;
    expect(fila!.cuentaBorrada).toBe(true);
    expect(fila!.destino).toEqual({
      tipo: "banco",
      pais: "ES",
      moneda: "EUR",
      pista: "1332",
      titular: null,
      falta: [],
    });
    expect(fila!.datosCompletosDisponibles).toBe(false);

    const h = await html();
    expect(h).not.toContain(IBAN_OK);
    expect(h, "el titular escrito de una cuenta borrada se ve").not.toContain("Marta Ruiz");
    expect(h, "el sello de la baja se ve").not.toContain("del_pqa1iban");
    expect(h).toContain("Cuenta eliminada");
  });

  it("PDC: borrada de verdad (sin `datosPago`): país, moneda y pista de sus copias, y lo dice", async () => {
    const id = await pedir();
    await mover(id, "REJECTED");
    await borrarCuenta();
    await prisma.withdrawal.update({ where: { id }, data: { datosPago: null } });

    const [fila] = (await listarRetiradas(prisma)).items;
    expect(fila!.destino).toEqual({ tipo: "borrado", pais: "ES", moneda: "EUR", pista: "1332" });
    expect(fila!.datosCompletosDisponibles).toBe(false);
    expect(await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id })).toEqual({
      estado: "rechazado",
      motivo: "NO_DISPONIBLE",
    });

    const h = await html();
    expect(h).toContain("Datos bancarios borrados con la cuenta.");
    expect(h).not.toContain("No se ha podido descifrar");
    expect(h).toContain("····1332");
  });
});

describe("pedir los datos completos", () => {
  it("con el cobro en curso: los da en el orden de Wise, y deja UNA fila de rastro sin ningún dato", async () => {
    const id = await pedir();
    const r = await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id });
    expect(r).toEqual({
      estado: "hecho",
      datos: {
        moneda: "EUR",
        tipo: "Dentro de Europa",
        campos: [{ etiqueta: "IBAN", valor: IBAN_OK }],
        titular: "Marta Ruiz",
        direccion: [
          { etiqueta: "País", valor: "ES" },
          { etiqueta: "Ciudad", valor: "Madrid" },
          { etiqueta: "Dirección del destinatario", valor: "Calle Mayor 1" },
          { etiqueta: "Código postal", valor: "28013" },
        ],
        falta: [],
      },
      importeCents: 7500,
      currency: DEFAULT_CURRENCY,
    });

    const rastro = await vistas(id);
    expect(rastro).toHaveLength(1);
    expect(rastro[0]!.actorId).toBe(adminId);
    expect(rastro[0]!.targetType).toBe("WITHDRAWAL");
    expect(rastro[0]!.metadata).toEqual({ userId });
    expect(JSON.stringify(rastro), "el IBAN está en la traza").not.toContain(IBAN_OK);
    expect(JSON.stringify(rastro), "la dirección está en la traza").not.toContain("Calle Mayor");
  });

  it("de EE. UU.: la ruta, la cuenta y el tipo con su nombre; la dirección con el estado", async () => {
    const id = await pedir(7500, CUENTA_US);
    const r = await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id });
    if (r.estado !== "hecho") throw new Error(r.motivo);
    expect(r.datos.moneda).toBe("USD");
    expect(r.datos.tipo).toBe("ACH");
    expect(r.datos.campos).toEqual([
      { etiqueta: "Número de ruta ACH", valor: "026009593" },
      { etiqueta: "Número de cuenta", valor: CUENTA_US_NUMERO },
      { etiqueta: "Tipo de cuenta", valor: "CHECKING", nombre: "Corriente" },
    ]);
    expect(r.datos.direccion[1]).toEqual({ etiqueta: "Estado", valor: "TX", nombre: "Texas" });
  });

  it("también aceptada y en proceso (es cuando se transfiere)", async () => {
    const id = await pedir();
    await mover(id, "APPROVED");
    expect(
      (await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id })).estado,
    ).toBe("hecho");
    await mover(id, "PROCESSING");
    expect(
      (await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id })).estado,
    ).toBe("hecho");
    expect(await vistas(id)).toHaveLength(2);
  });

  it("pagada o rechazada: NO_DISPONIBLE, y sin rastro (no se miró nada)", async () => {
    const pagada = await pedir();
    await mover(pagada, "APPROVED");
    await mover(pagada, "PROCESSING");
    await mover(pagada, "PAID");
    const rechazada = await pedir();
    await mover(rechazada, "REJECTED");

    for (const id of [pagada, rechazada]) {
      expect(await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id })).toEqual({
        estado: "rechazado",
        motivo: "NO_DISPONIBLE",
      });
      expect(await vistas(id)).toHaveLength(0);
    }
  });

  it("la cuenta borrada: NO_DISPONIBLE aunque el cobro siguiera vivo", async () => {
    const id = await pedir();
    await borrarCuenta();
    expect(await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id })).toEqual({
      estado: "rechazado",
      motivo: "NO_DISPONIBLE",
    });
    expect(await vistas(id)).toHaveLength(0);
  });

  it("una que no existe: NO_EXISTE", async () => {
    expect(
      await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: "no-existe" }),
    ).toEqual({ estado: "rechazado", motivo: "NO_EXISTE" });
  });
});

describe("una retirada pedida con un IBAN de antes de Wise (PCI · paso 4)", () => {
  /** Como las dejó la migración: la copia v1, sin país ni moneda de cobro. */
  const antigua = () =>
    prisma.withdrawal.create({
      data: {
        userId,
        amountCents: 6000,
        currency: DEFAULT_CURRENCY,
        status: "PENDING",
        metodo: "BANK",
        datosPago: cifrarDatoDePago(JSON.stringify({ iban: IBAN_OK, titular: "Marta Ruiz" })),
        pista: IBAN_OK.slice(-4),
        idempotencyKey: `antigua:${userId}`,
      },
      select: { id: true },
    });

  it("la lista dice lo que hay y lo que falta, sin el número", async () => {
    await antigua();
    const [fila] = (await listarRetiradas(prisma)).items;
    expect(fila!.destino).toEqual({
      tipo: "banco",
      pais: "ES",
      moneda: null,
      pista: "1332",
      titular: "Marta Ruiz",
      falta: ["MONEDA", "DIRECCION"],
    });
    const h = await html();
    expect(h).not.toContain(IBAN_OK);
    expect(h).toContain("ES · sin moneda · ");
    expect(h).toContain("Faltan la moneda en que la recibe y su dirección");
  });

  it("los datos completos: el IBAN y el titular que hay, y lo que falta", async () => {
    const { id } = await antigua();
    const r = await datosCompletosDeRetirada(prisma, { actorId: adminId, retiradaId: id });
    expect(r).toEqual({
      estado: "hecho",
      datos: {
        moneda: null,
        tipo: "IBAN",
        campos: [{ etiqueta: "IBAN", valor: IBAN_OK }],
        titular: "Marta Ruiz",
        direccion: [],
        falta: ["MONEDA", "DIRECCION"],
      },
      importeCents: 6000,
      currency: DEFAULT_CURRENCY,
    });
  });
});
