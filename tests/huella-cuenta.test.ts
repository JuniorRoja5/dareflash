/**
 * «UNA CUENTA BANCARIA, UNA CUENTA DE LA APP», PARA CUALQUIER TIPO DE CUENTA (PCI, paso 3).
 *
 * Antes de Wise la huella era la del IBAN. Ahora una cuenta puede ser una CLABE, un ABA, un sort code…
 * y la huella sale de su FORMA CANÓNICA (`canonicaDeCuenta`): la misma cuenta escrita de dos maneras, o
 * llegada por dos tipos de Wise, da la misma huella. Se fija:
 *
 *  - con IBAN, la huella es EXACTAMENTE la de antes (las guardadas siguen bloqueando), también si el IBAN
 *    llega como número de cuenta de un SWIFT;
 *  - la misma CLABE (con espacios o sin ellos), el mismo ABA (por `aba` o por `fedwire_local`, corriente
 *    o de ahorro) y el mismo SWIFT (BIC de 8 o de 11) son la misma cuenta;
 *  - clases distintas no chocan aunque los números coincidan;
 *  - el buscador del panel encuentra cada clase y desligar funciona con cualquiera.
 *
 * Para romperlo: volver a la canónica genérica (tipo + país + campos) en `canonicaDeCuenta` (rojo:
 * `aba` y `fedwire_local`, el BIC de 11 y el IBAN dentro de un SWIFT dejan de ser la misma cuenta), o
 * quitar una clase de `canonicasDeBusqueda` (rojo: el panel no la encuentra).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatosCuenta } from "../src/lib/datos-cobro";
import type { PrismaClient } from "../src/generated/prisma/client";

import { cuentaDeIban } from "./helpers/cuentas";
import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

vi.mock("@/config/constants", async (original) => ({
  ...(await original<typeof import("@/config/constants")>()),
  VERIFICACION_IDENTIDAD_EXIGIDA: false,
}));
vi.mock("@/config/env", async () => {
  const { falso: f } = await import("./helpers/valores-falsos");
  return {
    env: {
      PAGOS_SECRET: f("pagos-huella-cuenta-de-cuarenta-caracteres-o-mas"),
      AUTH_SECRET: f("auth-huella-cuenta"),
    },
  };
});

const { canonicaDeCuenta, canonicasDeBusqueda } = await import("../src/lib/datos-cobro");
const { huellasCuenta, huellasIban } = await import("../src/server/security/cifrado-pagos");
const { guardarMetodoPago } = await import("../src/server/services/metodos-pago");
const { ligarIban } = await import("../src/server/services/ligar-iban");
const { buscarIbanLigado, desligarIban } = await import("../src/server/services/iban-panel");

const IBAN = "ES9121000418450200051332";

/** Una cuenta de Wise de cualquier tipo, con la dirección que exige `prepararCuenta`. */
function cuenta(
  pais: string,
  moneda: string,
  tipo: string,
  campos: Record<string, string>,
): DatosCuenta {
  return {
    v: 2,
    pais,
    moneda,
    tipo,
    tituloTipo: tipo,
    campos: Object.entries(campos).map(([clave, valor]) => ({ clave, etiqueta: clave, valor })),
    direccion: [
      { clave: "address.country", etiqueta: "País", valor: pais },
      { clave: "address.city", etiqueta: "Ciudad", valor: "Ciudad" },
      { clave: "address.firstLine", etiqueta: "Dirección", valor: "Calle 1" },
      { clave: "address.postCode", etiqueta: "Código postal", valor: "00000" },
    ],
    titular: "Marta Ruiz",
  };
}

const CLABE = "032180000118359719";
const aba = (tipo = "aba", accountType = "CHECKING") =>
  cuenta("US", "USD", tipo, { abartn: "026009593", accountNumber: "12345678", accountType });
const clabe = (valor = CLABE) => cuenta("MX", "MXN", "mexican", { clabe: valor });
const swift = (bic: string, accountNumber: string) =>
  cuenta("DE", "USD", "swift_code", { accountNumber, swiftCode: bic });

describe("la forma canónica", () => {
  it("con IBAN es el IBAN normalizado: el de antes de Wise, el campo IBAN y el IBAN dentro de un SWIFT", () => {
    const esperada = IBAN;
    expect(canonicaDeCuenta({ v: 1, iban: "es91 2100 0418 4502 0005 1332", titular: "M" })).toBe(
      esperada,
    );
    expect(canonicaDeCuenta(cuentaDeIban({ iban: IBAN, titular: "M" }))).toBe(esperada);
    expect(canonicaDeCuenta(swift("CAIXESBBXXX", "ES91 2100 0418 4502 0005 1332"))).toBe(esperada);
    // Y por tanto, la HUELLA de siempre: las guardadas antes de Wise siguen bloqueando.
    expect(huellasCuenta(swift("CAIXESBBXXX", IBAN))).toEqual(huellasIban(IBAN));
  });

  it("la misma cuenta escrita de dos maneras, o por dos tipos de Wise, es la misma", () => {
    expect(canonicaDeCuenta(clabe("032180 00011 8359719"))).toBe(`CLABE:MX:${CLABE}`);
    expect(canonicaDeCuenta(aba("fedwire_local"))).toBe(canonicaDeCuenta(aba()));
    expect(canonicaDeCuenta(aba("aba", "SAVINGS"))).toBe(canonicaDeCuenta(aba()));
    expect(canonicaDeCuenta(aba())).toBe("ABA:US:026009593:12345678");
    expect(canonicaDeCuenta(swift("DEUTDEFFXXX", "123456789"))).toBe(
      canonicaDeCuenta(swift("DEUTDEFF", "123456789")),
    );
  });

  it("clases distintas no chocan aunque los números coincidan", () => {
    const sort = cuenta("GB", "GBP", "sort_code", {
      sortCode: "123456",
      accountNumber: "12345678",
    });
    const bsb = cuenta("AU", "AUD", "australian", { bsbCode: "123456", accountNumber: "12345678" });
    expect(canonicaDeCuenta(sort)).toBe("SORT:GB:123456:12345678");
    expect(canonicaDeCuenta(bsb)).toBe("BSB:AU:123456:12345678");
    expect(huellasCuenta(sort)[0]).not.toBe(huellasCuenta(bsb)[0]);
  });

  it("el buscador del panel genera la canónica de cada clase", () => {
    expect(canonicasDeBusqueda(IBAN)).toEqual([IBAN]);
    // Con los espacios con que se escribe (antes de la PCI el buscador ya lo aceptaba así).
    expect(canonicasDeBusqueda("ES91 2100 0418 4502 0005 1332")).toEqual([IBAN]);
    expect(canonicasDeBusqueda("032 180 000118359719")).toEqual([`CLABE:MX:${CLABE}`]);
    expect(canonicasDeBusqueda(CLABE)).toEqual([`CLABE:MX:${CLABE}`]);
    expect(canonicasDeBusqueda("026009593 12345678")).toEqual([canonicaDeCuenta(aba())]);
    expect(canonicasDeBusqueda("123456 12345678")).toEqual([
      "SORT:GB:123456:12345678",
      "BSB:AU:123456:12345678",
    ]);
    expect(canonicasDeBusqueda("DEUTDEFFXXX 123456789")).toEqual([
      canonicaDeCuenta(swift("DEUTDEFF", "123456789")),
    ]);
    expect(canonicasDeBusqueda("hola")).toEqual([]);
    expect(canonicasDeBusqueda("uno dos tres")).toEqual([]);
  });
});

describe("guardar: una cuenta bancaria, una cuenta de la app", () => {
  let prisma: PrismaClient;
  let marta: string;
  let pedro: string;

  beforeAll(() => {
    prisma = createTestPrisma();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    marta = await crearUsuario(prisma, { username: "marta_huella" });
    pedro = await crearUsuario(prisma, { username: "pedro_huella" });
  });

  const rechazo = async (userId: string, c: DatosCuenta) => {
    const r = await guardarMetodoPago(prisma, { userId, cuenta: c });
    return r.ok ? "OK" : r.rechazo;
  };

  it("un IBAN ligado ANTES de Wise (su huella de siempre) sigue bloqueando a otra cuenta", async () => {
    // Como lo dejó el alta de antes de la PCI: la huella del IBAN, ligada a Marta.
    await prisma.$transaction((tx) =>
      ligarIban(tx, {
        huellas: huellasIban(IBAN),
        userId: marta,
        pista: "1332",
        ahora: new Date(),
      }),
    );
    expect(await rechazo(pedro, cuentaDeIban({ iban: IBAN, titular: "Pedro" }))).toBe(
      "IBAN_EN_OTRA_CUENTA",
    );
    // También si lo trae como número de cuenta de un SWIFT.
    expect(await rechazo(pedro, swift("CAIXESBBXXX", IBAN))).toBe("IBAN_EN_OTRA_CUENTA");
  });

  it("la misma CLABE en dos cuentas: la segunda se rechaza, escrita como se escriba", async () => {
    expect(await rechazo(marta, clabe())).toBe("OK");
    expect(await rechazo(pedro, clabe("032180 00011 8359719"))).toBe("IBAN_EN_OTRA_CUENTA");
    expect(await prisma.paymentMethod.count({ where: { userId: pedro } })).toBe(0);
  });

  it("el mismo ABA por `fedwire_local`: rechazado", async () => {
    expect(await rechazo(marta, aba())).toBe("OK");
    expect(await rechazo(pedro, aba("fedwire_local", "SAVINGS"))).toBe("IBAN_EN_OTRA_CUENTA");
  });

  it("control: dos cuentas de verdad distintas entran", async () => {
    expect(await rechazo(marta, clabe())).toBe("OK");
    expect(await rechazo(pedro, clabe("032180000118357897"))).toBe("OK");
  });

  it("el panel encuentra una CLABE y un ABA, y desligar los suelta para otra cuenta", async () => {
    expect(await rechazo(marta, clabe())).toBe("OK");
    expect(await rechazo(marta, aba())).toBe("OK");

    const porClabe = await buscarIbanLigado(prisma, "03218 0000118359719");
    expect(porClabe?.cuenta.id).toBe(marta);
    expect(porClabe?.pista).toBe("9719");
    const porAba = await buscarIbanLigado(prisma, "026009593 12345678");
    expect(porAba?.cuenta.id).toBe(marta);

    const admin = await crearUsuario(prisma, { username: "admin_huella" });
    const r = await desligarIban(prisma, {
      huella: porClabe!.huella,
      userId: marta,
      adminId: admin,
      motivo: "La CLABE es de otra persona",
      ahora: new Date(),
    });
    expect(r).toEqual({ ok: true, metodosBorrados: 1 });
    expect(await rechazo(pedro, clabe())).toBe("OK");
    // El ABA sigue siendo de Marta.
    expect(await rechazo(pedro, aba())).toBe("IBAN_EN_OTRA_CUENTA");
  });
});
