/**
 * LOS MÉTODOS DE COBRO GUARDADOS — la única pantalla en la que alguien escribe su IBAN.
 *
 * Aquí es donde el dato de pago ENTRA EN CLARO al sistema, así que aquí están las puertas que antes
 * estaban en la solicitud:
 *
 *  - LA FORMA SE VALIDA ANTES DE GUARDAR, contra los requisitos de Wise (PCI): eso lo hace
 *    `prepararCuenta` en la ruta (`cuenta-wise-validar`, `metodos-pago-wise`), y este servicio recibe
 *    la cuenta ya validada. Aquí: que guarda lo que recibe, con su país, su moneda y su tipo.
 *  - SE GUARDA CIFRADO, y FALLA CERRADA: sin `PAGOS_SECRET` no se guarda nada. Guardar el IBAN "en
 *    claro mientras tanto" es exactamente la fuga que el cifrado evita, y además silenciosa.
 *  - EL DTO ES LA PUERTA: `datosPago` no sale ni para pintar la lista propia.
 *  - BORRAR AUTORIZA EN EL `where`: el método de otra persona no se borra y se responde lo mismo.
 *
 * Para romperlo a propósito: no copiar las `columnas` al crear (rojo en la sección de la cuenta),
 * quitar el `cifradoDePagosDisponible()` (rojo: el fallo cerrado), meter `datosPago` en
 * `MetodoPagoPropio` (rojo), o cambiar el `deleteMany` por `delete` del id a secas (rojo: se borra
 * el de otra persona).
 */
import { falso } from "./helpers/valores-falsos";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// ESTE TEST NO ES DE LA PUERTA DE IDENTIDAD (PV3b): prueba los métodos de cobro con la puerta APAGADA a propósito,
// como era cuando se escribió. La puerta encendida la fijan `identidad-encendida` y los `identidad-*`.
vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));

import type { PrismaClient } from "../src/generated/prisma/client";
import type { DatosCuenta } from "../src/lib/datos-cobro";
import type { DestinoRetirada } from "../src/lib/retirada";

vi.mock("@/config/env", () => ({
  env: { PAGOS_SECRET: "y".repeat(40), AUTH_SECRET: falso("auth-secret-metodos") },
}));

import {
  borrarMetodoPago,
  guardarMetodoPago,
  MAX_METODOS_PAGO,
  misMetodosPago,
  reemplazarMetodoPago,
} from "../src/server/services/metodos-pago";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { cuentaDeIban } from "./helpers/cuentas";

let prisma: PrismaClient;
let userId: string;

const IBAN_OK = "ES9121000418450200051332";
const IBAN_OTRO = "DE89370400440532013000";

const BANCO: DestinoRetirada = { metodo: "BANK", iban: IBAN_OK, titular: "Marta Ruiz" };
/** Otra cuenta, para distinguir por la pista cuál de las dos quedó. */
const BANCO_2: DestinoRetirada = { metodo: "BANK", iban: IBAN_OTRO, titular: "Marta Ruiz" };

/** Una CLABE mexicana, con la forma que deja `prepararCuenta` (fixture real `requisitos-MXN-es`). */
const CLABE: DatosCuenta = {
  v: 2,
  pais: "MX",
  moneda: "MXN",
  tipo: "mexican",
  tituloTipo: "CLABE",
  campos: [{ clave: "clabe", etiqueta: "CLABE", valor: "032180000118357897" }],
  direccion: [
    { clave: "address.country", etiqueta: "País", valor: "MX" },
    { clave: "address.city", etiqueta: "Ciudad", valor: "Ciudad de México" },
    { clave: "address.firstLine", etiqueta: "Dirección", valor: "Av. Reforma 1" },
    { clave: "address.postCode", etiqueta: "Código postal", valor: "06600" },
  ],
  titular: "Marta Ruiz",
};

beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma);
});

describe("guardar un método", () => {
  it("se guarda cifrado y se recupera por la pista, no por el dato", async () => {
    const r = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
    expect(r.ok).toBe(true);

    const fila = await prisma.paymentMethod.findUniqueOrThrow({
      where: { id: r.ok ? r.id : "" },
    });
    expect(fila.datosPago, "el IBAN está en claro en la base de datos").not.toContain(IBAN_OK);
    expect(fila.datosPago, "el titular está en claro").not.toContain("Marta");
    expect(fila.datosPago, "no está cifrado con el formato versionado").toMatch(/^v1:/);
    expect(fila.pista).toBe(IBAN_OK.slice(-4));
    expect(fila.metodo).toBe("BANK");

    const mios = await misMetodosPago(prisma, userId, null);
    expect(mios).toEqual([
      {
        id: fila.id,
        metodo: "BANK",
        pista: IBAN_OK.slice(-4),
        createdAt: fila.createdAt,
        // Con la puerta de identidad apagada (la de estos tests) no se exige titular: cobrable.
        comprobacion: "COMPROBADO",
        // PCI: dónde y en qué moneda se cobra, y si está completo (con moneda) para pedir un cobro.
        pais: "ES",
        moneda: "EUR",
        tipoCuenta: "iban",
        completo: true,
      },
    ]);
  });

  it("el DTO propio NO lleva los datos de pago: la puerta es el DTO, no el `select`", async () => {
    await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
    const mios = await misMetodosPago(prisma, userId, null);
    const json = JSON.stringify(mios);
    expect(json, "los datos de pago viajan en el DTO propio").not.toMatch(
      // Ni la huella del IBAN, ni la verificación, ni el nombre verificado (PV4). `"iban":` es la
      // CLAVE: el VALOR `iban` sí viaja, es el tipo de cuenta de Wise (`tipoCuenta`, PCI).
      /datosPago|"iban":|titular|v1:|huella|verificacion|nombre/i,
    );
    expect(json, "el número de cuenta viaja en el DTO propio").not.toContain(IBAN_OK);
  });

  it("solo son MÍOS los míos: la lista de otra persona no se mezcla", async () => {
    const otra = await crearUsuario(prisma, { username: "la_otra" });
    await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
    await guardarMetodoPago(prisma, { userId: otra, cuenta: cuentaDeIban(BANCO_2) });

    expect((await misMetodosPago(prisma, userId, null)).map((m) => m.pista)).toEqual([
      IBAN_OK.slice(-4),
    ]);
    expect((await misMetodosPago(prisma, otra, null)).map((m) => m.pista)).toEqual([
      IBAN_OTRO.slice(-4),
    ]);
  });

  it("hay un tope, y se mide por persona", async () => {
    for (let i = 0; i < MAX_METODOS_PAGO; i++) {
      const r = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
      expect(r.ok, `el método ${i + 1} no entró`).toBe(true);
    }
    const sobra = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
    expect(sobra.ok).toBe(false);
    expect(sobra.ok === false && sobra.rechazo).toBe("DEMASIADOS");
    expect(await prisma.paymentMethod.count({ where: { userId } })).toBe(MAX_METODOS_PAGO);

    // Y el tope de una no gasta el de la otra: se cuenta por `userId`, no en global. Con OTRO IBAN: el
    // mismo ya es de la primera cuenta (PV4, «un IBAN, una cuenta»).
    const otra = await crearUsuario(prisma, { username: "la_otra" });
    expect(
      (await guardarMetodoPago(prisma, { userId: otra, cuenta: cuentaDeIban(BANCO_2) })).ok,
    ).toBe(true);
  });
});

describe("la cuenta: se guarda la que llega, ya validada contra Wise", () => {
  it("una IBAN en euros: país, moneda y tipo en sus columnas, y la pista del IBAN", async () => {
    const r = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
    expect(r.ok).toBe(true);
    const fila = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: r.ok ? r.id : "" } });
    expect([fila.metodo, fila.pais, fila.moneda, fila.tipoCuenta, fila.pista]).toEqual([
      "BANK",
      "ES",
      "EUR",
      "iban",
      IBAN_OK.slice(-4),
    ]);
    const [m] = await misMetodosPago(prisma, userId, null);
    expect(m).toMatchObject({ pais: "ES", moneda: "EUR", tipoCuenta: "iban", completo: true });
  });

  it("una CLABE mexicana: su pista son los 4 últimos de la CLABE", async () => {
    const r = await guardarMetodoPago(prisma, { userId, cuenta: CLABE });
    expect(r.ok).toBe(true);
    const fila = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: r.ok ? r.id : "" } });
    expect([fila.pais, fila.moneda, fila.tipoCuenta, fila.pista]).toEqual([
      "MX",
      "MXN",
      "mexican",
      "7897",
    ]);
  });
});

describe("sin cifrado no se guarda un dato de pago", () => {
  it("falla cerrada: no se guarda nada en claro 'mientras tanto'", async () => {
    vi.resetModules();
    vi.doMock("@/config/env", () => ({ env: { PAGOS_SECRET: undefined } }));
    const { guardarMetodoPago: sinClave } = await import("../src/server/services/metodos-pago");

    const r = await sinClave(prisma, { userId, cuenta: cuentaDeIban(BANCO) });

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.rechazo).toBe("SIN_CIFRADO");
    expect(await prisma.paymentMethod.count()).toBe(0);
    vi.doUnmock("@/config/env");
    vi.resetModules();
  });
});

describe("sustituir un método ('editar')", () => {
  /** El id del método guardado, o revienta: una fixture que calla deja el caso midiendo nada. */
  async function guardar(destino: DestinoRetirada = BANCO, deQuien = ""): Promise<string> {
    const r = await guardarMetodoPago(prisma, {
      userId: deQuien || userId,
      cuenta: cuentaDeIban(destino),
    });
    if (!r.ok) throw new Error(`la fixture no pudo guardar: ${r.rechazo}`);
    return r.id;
  }

  it("el viejo se va y el nuevo entra: nunca quedan los dos", async () => {
    const viejo = await guardar();
    const r = await reemplazarMetodoPago(prisma, {
      userId,
      metodoId: viejo,
      cuenta: cuentaDeIban(BANCO_2),
    });

    expect(r.ok).toBe(true);
    const mios = await misMetodosPago(prisma, userId, null);
    expect(mios).toHaveLength(1);
    expect(mios[0]!.pista).toBe(IBAN_OTRO.slice(-4));
    expect(await prisma.paymentMethod.findUnique({ where: { id: viejo } })).toBeNull();
  });

  it("CON EL TOPE LLENO se puede sustituir: no es un alta", async () => {
    // El tope cuenta lo que quedará, no lo que hay: si contara lo que hay, quien tiene los cinco no
    // podría cambiar una cuenta sin borrar antes —y borrar antes es quedarse sin ninguna si falla—.
    const ids: string[] = [];
    for (let i = 0; i < MAX_METODOS_PAGO; i++) ids.push(await guardar());

    const r = await reemplazarMetodoPago(prisma, {
      userId,
      metodoId: ids[0]!,
      cuenta: cuentaDeIban(BANCO_2),
    });

    expect(r.ok, "con el tope lleno no deja ni sustituir").toBe(true);
    expect(await prisma.paymentMethod.count({ where: { userId } })).toBe(MAX_METODOS_PAGO);
  });

  it("UN RECHAZO NO BORRA NADA, que es el fallo que casi se cuela", async () => {
    // ┌───────────────────────────────────────────────────────────────────────────────────────────┐
    // │ La primera versión borraba, contaba y devolvía `DEMASIADOS` si no cabía. Pero DEVOLVER un  │
    // │ valor desde una transacción de Prisma la CONFIRMA (solo revierte si lanza): ese "no se ha  │
    // │ podido" habría dejado a la persona sin su método y con el IBAN recién tecleado perdido.    │
    // │ Aquí se comprueba con el rechazo que queda dentro: la cuenta nueva es de otra persona.     │
    // └───────────────────────────────────────────────────────────────────────────────────────────┘
    const viejo = await guardar();
    await guardar(BANCO_2, await crearUsuario(prisma));
    const r = await reemplazarMetodoPago(prisma, {
      userId,
      metodoId: viejo,
      cuenta: cuentaDeIban(BANCO_2),
    });

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.rechazo).toBe("IBAN_EN_OTRA_CUENTA");
    const mios = await misMetodosPago(prisma, userId, null);
    expect(
      mios.map((m) => m.id),
      "el rechazo se llevó el método por delante",
    ).toEqual([viejo]);
  });

  it("y sin cifrado tampoco: falla cerrada antes de tocar nada", async () => {
    const viejo = await guardar();
    vi.resetModules();
    vi.doMock("@/config/env", () => ({ env: { PAGOS_SECRET: undefined } }));
    const { reemplazarMetodoPago: sinClave } = await import("../src/server/services/metodos-pago");

    const r = await sinClave(prisma, { userId, metodoId: viejo, cuenta: cuentaDeIban(BANCO) });

    expect(r.ok === false && r.rechazo).toBe("SIN_CIFRADO");
    expect(await prisma.paymentMethod.count({ where: { userId } })).toBe(1);
    vi.doUnmock("@/config/env");
    vi.resetModules();
  });

  it("el método de OTRA PERSONA no se sustituye ni se borra", async () => {
    const otra = await crearUsuario(prisma, { username: "la_otra" });
    const suyo = await guardar(BANCO, otra);

    const r = await reemplazarMetodoPago(prisma, {
      userId,
      metodoId: suyo,
      cuenta: cuentaDeIban(BANCO_2),
    });

    // La operación se trata como un alta MÍA: el suyo sigue intacto y yo me quedo con uno nuevo.
    expect(r.ok).toBe(true);
    expect(await prisma.paymentMethod.findUnique({ where: { id: suyo } })).not.toBeNull();
    expect(await prisma.paymentMethod.count({ where: { userId: otra } })).toBe(1);
    expect(await prisma.paymentMethod.count({ where: { userId } })).toBe(1);
  });

  it("y el dato nuevo queda CIFRADO, como el de un alta", async () => {
    const viejo = await guardar(BANCO_2);
    const r = await reemplazarMetodoPago(prisma, {
      userId,
      metodoId: viejo,
      cuenta: cuentaDeIban(BANCO),
    });
    const fila = await prisma.paymentMethod.findUniqueOrThrow({ where: { id: r.ok ? r.id : "" } });
    expect(fila.datosPago).not.toContain(IBAN_OK);
    expect(fila.datosPago).toMatch(/^v1:/);
    expect(fila.pista, "se quedó la pista del método anterior").toBe(IBAN_OK.slice(-4));
  });
});

describe("borrar un método", () => {
  it("el propio se borra", async () => {
    const r = await guardarMetodoPago(prisma, { userId, cuenta: cuentaDeIban(BANCO) });
    const metodoId = r.ok ? r.id : "";

    expect((await borrarMetodoPago(prisma, { userId, metodoId })).borrado).toBe(true);
    expect(await misMetodosPago(prisma, userId, null)).toEqual([]);
  });

  it("el de OTRA PERSONA no se borra, y se responde lo mismo que si no existiera", async () => {
    // La autorización va en el `where` del `deleteMany`: si fuera un `if` después de leer, un día
    // alguien quita `userId` del `select` y el chequeo pasa a comparar `undefined` — borrando el
    // método de cualquiera que conozca un id.
    const otra = await crearUsuario(prisma, { username: "la_otra" });
    const r = await guardarMetodoPago(prisma, { userId: otra, cuenta: cuentaDeIban(BANCO) });
    const suyo = r.ok ? r.id : "";

    const ajeno = await borrarMetodoPago(prisma, { userId, metodoId: suyo });
    const fantasma = await borrarMetodoPago(prisma, { userId, metodoId: "no-existe" });

    expect(ajeno.borrado, "se borró el método de otra persona").toBe(false);
    expect(fantasma.borrado).toBe(false);
    expect(ajeno).toEqual(fantasma);
    expect(await prisma.paymentMethod.count({ where: { userId: otra } })).toBe(1);
  });
});
