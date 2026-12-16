/**
 * LA VALIDACIÓN DE UNA CUENTA CONTRA LOS REQUISITOS DE WISE (PCI, paso 2) — pura, con respuestas reales.
 *
 * Es la MISMA función en el navegador y en el servidor (`validarCuenta`): el navegador solo adelanta el
 * «no». Fija: un obligatorio que falta, un valor que no pasa la expresión de Wise (que se exige ENTERA),
 * la longitud, un valor de una lista que no está en ella, que lo que Wise no pide se descarta, que el
 * tipo de destinatario es siempre particular y que la dirección es obligatoria (con el estado en EE. UU.,
 * Canadá y Brasil).
 */
import { describe, expect, it } from "vitest";

import {
  camposDeRefresco,
  conDireccionObligatoria,
  leerRequisitos,
  TIPO_SWIFT,
  type TipoCuenta,
  validarCuenta,
  validarTitular,
} from "../src/lib/cuenta-wise";
import { mensajeRechazoCuenta } from "../src/lib/metodo-pago-cuerpo";
import { ibanConControlValido } from "../src/lib/retirada";
import { de } from "../src/textos/de";
import { en } from "../src/textos/en";
import { es } from "../src/textos/es";
import {
  identificadorDeCuenta,
  leerDatosCobro,
  serializarDatosCuenta,
} from "../src/lib/datos-cobro";
import { fixtureWise } from "./helpers/wise-falso";

const tipo = (fichero: string, t: string): TipoCuenta =>
  leerRequisitos(fixtureWise(fichero)).find((x) => x.tipo === t)!;

const DIRECCION_MX = {
  "address.country": "MX",
  "address.city": "Ciudad de México",
  "address.firstLine": "Av. Reforma 1",
  "address.postCode": "06600",
};

describe("MXN · CLABE", () => {
  const mexican = conDireccionObligatoria(tipo("requisitos-MXN-es.json", "mexican"), "MX");

  it("una CLABE de 18 cifras con su dirección pasa; el tipo de destinatario sale particular", () => {
    const r = validarCuenta(mexican, { clabe: "032180000118359719", ...DIRECCION_MX });
    expect(r).toEqual({
      ok: true,
      valores: { legalType: "PRIVATE", clabe: "032180000118359719", ...DIRECCION_MX },
    });
  });

  it("aunque el navegador mande BUSINESS, sale PRIVATE", () => {
    const r = validarCuenta(mexican, {
      legalType: "BUSINESS",
      clabe: "032180000118359719",
      ...DIRECCION_MX,
    });
    expect(r.ok && r.valores["legalType"]).toBe("PRIVATE");
  });

  it("sin la CLABE: FALTA", () => {
    expect(validarCuenta(mexican, DIRECCION_MX)).toEqual({
      ok: false,
      errores: [{ clave: "clabe", motivo: "FALTA" }],
    });
  });

  it("una CLABE con letras no pasa la expresión de Wise", () => {
    const r = validarCuenta(mexican, { clabe: "03218000011835971X", ...DIRECCION_MX });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errores.map((e) => e.clave)).toEqual(["clabe"]);
  });

  it("lo que Wise no pide se descarta, no se guarda", () => {
    const r = validarCuenta(mexican, {
      clabe: "032180000118359719",
      ...DIRECCION_MX,
      notaLibre: "esto no lo pide Wise",
      __proto__: "x",
    });
    expect(r.ok && Object.keys(r.valores)).not.toContain("notaLibre");
  });

  it("sin dirección: cada campo de la dirección es FALTA", () => {
    const r = validarCuenta(mexican, { clabe: "032180000118359719" });
    expect(!r.ok && r.errores.map((e) => e.clave).sort()).toEqual([
      "address.city",
      "address.country",
      "address.firstLine",
      "address.postCode",
    ]);
  });
});

describe("USD · ACH (ABA)", () => {
  const base = tipo("requisitos-USD-es.json", "aba");
  const refrescado = tipo("refresco-USD-aba-US-es.json", "aba");
  const valores = {
    abartn: "026009593",
    accountNumber: "12345678",
    accountType: "CHECKING",
    "address.country": "US",
    "address.city": "Austin",
    "address.firstLine": "1 Main St",
    "address.postCode": "73301",
    "address.state": "TX",
  };

  it("con el estado, pasa (contra los requisitos refrescados)", () => {
    expect(validarCuenta(conDireccionObligatoria(refrescado, "US"), valores).ok).toBe(true);
  });

  it("en EE. UU. el estado es obligatorio aunque Wise no lo hubiera pedido todavía", () => {
    const sinEstado = Object.fromEntries(
      Object.entries(valores).filter(([k]) => k !== "address.state"),
    );
    const r = validarCuenta(conDireccionObligatoria(base, "US"), sinEstado);
    expect(r).toEqual({ ok: false, errores: [{ clave: "address.state", motivo: "FALTA" }] });
  });

  it("un estado que no está en la lista de Wise: VALOR", () => {
    const r = validarCuenta(conDireccionObligatoria(refrescado, "US"), {
      ...valores,
      "address.state": "XX",
    });
    expect(r).toEqual({ ok: false, errores: [{ clave: "address.state", motivo: "VALOR" }] });
  });

  it("un número de ruta de 8 cifras: LARGO; con una letra: FORMATO", () => {
    const t = conDireccionObligatoria(refrescado, "US");
    expect(validarCuenta(t, { ...valores, abartn: "02600959" })).toEqual({
      ok: false,
      errores: [{ clave: "abartn", motivo: "LARGO" }],
    });
    expect(validarCuenta(t, { ...valores, abartn: "02600959X" })).toEqual({
      ok: false,
      errores: [{ clave: "abartn", motivo: "FORMATO" }],
    });
  });

  it("el tipo de cuenta solo admite CHECKING o SAVINGS", () => {
    const r = validarCuenta(conDireccionObligatoria(refrescado, "US"), {
      ...valores,
      accountType: "OTRA",
    });
    expect(r).toEqual({ ok: false, errores: [{ clave: "accountType", motivo: "VALOR" }] });
  });

  it("los campos que obligan a refrescar: el país de la dirección (el tipo de destinatario no)", () => {
    expect(camposDeRefresco(base)).toEqual(["address.country"]);
  });
});

describe("la expresión de Wise se exige ENTERA", () => {
  it("una expresión sin anclar no deja pasar basura alrededor", () => {
    const t: TipoCuenta = {
      tipo: "x",
      titulo: "X",
      campos: [
        {
          clave: "cuenta",
          etiqueta: "Cuenta",
          tipo: "text",
          requerido: true,
          refrescar: false,
          regex: "\\d{4}",
          min: null,
          max: null,
          ejemplo: null,
          valores: null,
        },
      ],
    };
    expect(validarCuenta(t, { cuenta: "1234" }).ok).toBe(true);
    expect(validarCuenta(t, { cuenta: "a1234b" }).ok).toBe(false);
  });
});

describe("EUR · IBAN, GBP · sort code, AUD · BSB: los fixtures reales validan", () => {
  it("EUR", () => {
    const t = conDireccionObligatoria(tipo("requisitos-EUR-es.json", "iban"), "ES");
    const r = validarCuenta(t, {
      IBAN: "ES9121000418450200051332",
      "address.country": "ES",
      "address.city": "Madrid",
      "address.firstLine": "Calle Mayor 1",
      "address.postCode": "28013",
    });
    expect(r.ok).toBe(true);
  });

  it("GBP sin el sort code: FALTA", () => {
    const t = conDireccionObligatoria(tipo("requisitos-GBP-es.json", "sort_code"), "GB");
    const r = validarCuenta(t, {
      accountNumber: "31926819",
      "address.country": "GB",
      "address.city": "London",
      "address.firstLine": "1 High St",
      "address.postCode": "SW1A 1AA",
    });
    expect(!r.ok && r.errores).toEqual([{ clave: "sortCode", motivo: "FALTA" }]);
  });

  it("AUD con BSB y cuenta pasa", () => {
    const t = conDireccionObligatoria(tipo("requisitos-AUD-es.json", "australian"), "AU");
    const r = validarCuenta(t, {
      bsbCode: "062000",
      accountNumber: "12345678",
      "address.country": "AU",
      "address.city": "Sydney",
      "address.firstLine": "1 George St",
      "address.postCode": "2000",
      "address.state": "NSW",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
});

/**
 * LOS DÍGITOS DE CONTROL DEL IBAN (mod-97), en todo campo que sea un IBAN: el `IBAN` de una cuenta
 * IBAN y el número de cuenta de un SWIFT cuando trae forma de IBAN. Los IBAN válidos de los tests son
 * los ejemplos publicados de cada país (ECBS / bancos centrales).
 */
describe("el IBAN con sus dígitos de control (mod-97)", () => {
  const VALIDOS = [
    "ES9121000418450200051332",
    "DE89370400440532013000",
    "FR1420041010050500013M02606",
    "GB29NWBK60161331926819",
    "IT60X0542811101000000123456",
    "NL91ABNA0417164300",
  ];

  it("los IBAN válidos pasan, también con espacios y en minúsculas", () => {
    for (const iban of VALIDOS) expect(ibanConControlValido(iban), iban).toBe(true);
    expect(ibanConControlValido("es91 2100 0418 4502 0005 1332")).toBe(true);
  });

  it("cada uno con UNA cifra cambiada (en cualquier posición) deja de pasar", () => {
    for (const iban of VALIDOS) {
      for (let i = 2; i < iban.length; i++) {
        const c = iban[i]!;
        if (!/\d/.test(c)) continue;
        const otro = iban.slice(0, i) + String((Number(c) + 1) % 10) + iban.slice(i + 1);
        expect(ibanConControlValido(otro), otro).toBe(false);
      }
    }
  });

  it("sin forma de IBAN no hay control que cuadre", () => {
    expect(ibanConControlValido("ESAB21000418450200051332")).toBe(false);
    expect(ibanConControlValido("")).toBe(false);
  });

  const eur = conDireccionObligatoria(tipo("requisitos-EUR-es.json", "iban"), "ES");
  const DIRECCION_ES = {
    "address.country": "ES",
    "address.city": "Madrid",
    "address.firstLine": "Calle Mayor 1",
    "address.postCode": "28013",
  };

  it("el campo IBAN de Wise: una cifra cambiada es el motivo IBAN (no FORMATO)", () => {
    expect(validarCuenta(eur, { IBAN: "ES9121000418450200051333", ...DIRECCION_ES })).toEqual({
      ok: false,
      errores: [{ clave: "IBAN", motivo: "IBAN" }],
    });
    expect(validarCuenta(eur, { IBAN: "ES91 2100 0418 4502 0005 1332", ...DIRECCION_ES }).ok).toBe(
      true,
    );
  });

  const swift = conDireccionObligatoria(tipo("requisitos-USD-es.json", TIPO_SWIFT), "DE");
  const SWIFT_DE = {
    swiftCode: "COBADEFFXXX",
    "address.country": "DE",
    "address.city": "Berlin",
    "address.firstLine": "Unter den Linden 1",
    "address.postCode": "10117",
  };

  it("SWIFT: el número de cuenta con forma de IBAN se comprueba igual", () => {
    expect(validarCuenta(swift, { ...SWIFT_DE, accountNumber: "DE89370400440532013000" }).ok).toBe(
      true,
    );
    expect(validarCuenta(swift, { ...SWIFT_DE, accountNumber: "DE89370400440532013001" })).toEqual({
      ok: false,
      errores: [{ clave: "accountNumber", motivo: "IBAN" }],
    });
  });

  it("SWIFT: un número de cuenta que no es un IBAN no tiene control que mirar", () => {
    expect(validarCuenta(swift, { ...SWIFT_DE, accountNumber: "0532013000" }).ok).toBe(true);
  });

  it("la API dice lo mismo que el formulario cuando solo falla el control", () => {
    expect(mensajeRechazoCuenta("CAMPOS", [{ clave: "IBAN", motivo: "IBAN" }], {})).toEqual({
      clave: "cuentaIban",
    });
    // Con otro fallo además, la frase de siempre: nombra todos los campos.
    expect(
      mensajeRechazoCuenta(
        "CAMPOS",
        [
          { clave: "IBAN", motivo: "IBAN" },
          { clave: "address.city", motivo: "FALTA" },
        ],
        { IBAN: "IBAN", "address.city": "Ciudad" },
      ),
    ).toEqual({ clave: "cuentaCampos", params: { campos: "IBAN, Ciudad" } });
    for (const d of [es, en, de]) expect(d.api.cuentaIban).toBe(d.cobros.campo_IBAN);
  });
});

describe("el titular", () => {
  it("recortado y con un espacio entre palabras; de 2 a 120", () => {
    expect(validarTitular("  Marta   Ruiz ")).toBe("Marta Ruiz");
    expect(validarTitular("M")).toBeNull();
    expect(validarTitular("x".repeat(121))).toBeNull();
    expect(validarTitular(42)).toBeNull();
  });
});

describe("datosPago: las dos formas", () => {
  it("la de antes de Wise ({ iban, titular }) se sigue leyendo", () => {
    const d = leerDatosCobro(JSON.stringify({ iban: "ES91 2100 0418", titular: "Marta" }));
    expect(d).toEqual({ v: 1, iban: "ES91 2100 0418", titular: "Marta" });
    expect(d && identificadorDeCuenta(d)).toBe("ES9121000418");
  });

  it("la de Wise ida y vuelta; el identificador es la CLABE", () => {
    const datos = {
      v: 2 as const,
      pais: "MX",
      moneda: "MXN",
      tipo: "mexican",
      tituloTipo: "CLABE",
      campos: [{ clave: "clabe", etiqueta: "CLABE", valor: "032180000118359719" }],
      direccion: [{ clave: "address.country", etiqueta: "País", valor: "MX", nombre: "México" }],
      titular: "Ana López",
    };
    const d = leerDatosCobro(serializarDatosCuenta(datos));
    expect(d).toEqual(datos);
    expect(d && identificadorDeCuenta(d)).toBe("032180000118359719");
  });

  it("algo que no es ninguna de las dos: ilegible (null)", () => {
    expect(leerDatosCobro("no es json")).toBeNull();
    expect(leerDatosCobro(JSON.stringify({ v: 3 }))).toBeNull();
    expect(leerDatosCobro(JSON.stringify({ v: 2, pais: "MX" }))).toBeNull();
  });
});
