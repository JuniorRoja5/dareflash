/**
 * EL CLIENTE DE WISE (PCI, paso 1): solo lectura, sin token, contra un Wise FALSO que responde con
 * respuestas reales guardadas (`tests/helpers/wise-falso`). La CI no llama a Wise.
 *
 * Fija: qué URL se pide (solo una moneda ISO, sin token), el idioma de las etiquetas, la lectura de
 * los tipos de cuenta de EUR, USD, MXN, GBP y AUD, el refresco (con la dirección en EE. UU. aparece el
 * estado), las monedas de cada país, la caché de un día (y que un fallo no se guarda), y que todo
 * fallo —caído, lento, enorme, basura— es `WiseNoDisponible` sin el cuerpo.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { VALORES_HOST_WISE, WISE_CACHE_MS } from "../src/config/constants";
import { leerEnv } from "../src/config/env";
import {
  admiteParticular,
  leerRequisitos,
  RespuestaWiseInvalida,
  tiposParaParticular,
} from "../src/lib/cuenta-wise";
import {
  anidar,
  crearClienteWise,
  MonedaNoValida,
  TipoCuentaNoValido,
  WiseNoDisponible,
} from "../src/server/services/wise";
import { fixtureWise, levantarWiseFalso, type WiseFalso } from "./helpers/wise-falso";

let wise: WiseFalso;

beforeAll(async () => {
  wise = await levantarWiseFalso();
});
afterAll(async () => {
  await wise.cerrar();
});
beforeEach(() => {
  wise.modo = "normal";
  wise.peticiones.length = 0;
});

const cliente = (extra: { ahora?: () => number; timeoutMs?: number } = {}) =>
  crearClienteWise({ base: wise.base, ...extra });

const claves = (tipos: { campos: { clave: string }[] }[], tipo: string) =>
  tipos.find((t) => (t as { tipo?: string }).tipo === tipo)?.campos.map((c) => c.clave);

describe("los requisitos de cada moneda, leídos de respuestas reales", () => {
  it("EUR: IBAN y SWIFT; el IBAN pide el IBAN y la dirección", async () => {
    const tipos = await cliente().requisitos("EUR", "es");
    expect(tipos.map((t) => t.tipo)).toEqual(["iban", "swift_code"]);
    expect(claves(tipos, "iban")).toEqual([
      "legalType",
      "BIC",
      "IBAN",
      "address.country",
      "address.city",
      "address.firstLine",
      "address.postCode",
    ]);
  });

  it("USD: ACH (ABA) con número de ruta de 9 cifras, fedwire y SWIFT", async () => {
    const tipos = await cliente().requisitos("USD", "es");
    expect(tipos.map((t) => t.tipo)).toEqual(["aba", "fedwire_local", "swift_code"]);
    const ruta = tipos[0]!.campos.find((c) => c.clave === "abartn")!;
    expect(ruta).toMatchObject({ requerido: true, regex: "^\\d{9}$", min: 9, max: 9 });
    const tipoCuenta = tipos[0]!.campos.find((c) => c.clave === "accountType")!;
    expect(tipoCuenta.tipo).toBe("radio");
    expect(tipoCuenta.valores?.map((v) => v.clave)).toEqual(["CHECKING", "SAVINGS"]);
  });

  it("MXN: la CLABE; GBP: el sort code; AUD: el BSB", async () => {
    const c = cliente();
    expect(claves(await c.requisitos("MXN", "es"), "mexican")).toContain("clabe");
    expect(claves(await c.requisitos("GBP", "es"), "sort_code")).toContain("sortCode");
    expect(claves(await c.requisitos("AUD", "es"), "australian")).toContain("bsbCode");
  });

  it("las etiquetas vienen en el idioma pedido (Accept-Language)", async () => {
    const c = cliente();
    const es = await c.requisitos("USD", "es");
    const en = await c.requisitos("USD", "en");
    const etiqueta = (t: typeof es) => t[0]!.campos.find((x) => x.clave === "abartn")!.etiqueta;
    expect(etiqueta(es)).toBe("Número de ruta");
    expect(etiqueta(en)).not.toBe(etiqueta(es));
    expect(wise.peticiones.map((p) => p.idioma)).toEqual(["es", "en"]);
  });

  it("legalType se queda; los tipos que no admiten un particular no se ofrecen", async () => {
    const tipos = await cliente().requisitos("USD", "es");
    expect(tipos.every(admiteParticular)).toBe(true);
    const soloEmpresa = leerRequisitos([
      {
        type: "x_business",
        title: "Empresa",
        fields: [
          {
            name: "Tipo",
            group: [
              {
                key: "legalType",
                name: "Tipo",
                type: "select",
                required: true,
                refreshRequirementsOnChange: true,
                valuesAllowed: [{ key: "BUSINESS", name: "Empresa" }],
              },
            ],
          },
        ],
      },
    ]);
    expect(tiposParaParticular(soloEmpresa)).toEqual([]);
  });

  it("validationAsync no llega: el navegador no llama a ningún validador de Wise", async () => {
    const tipos = await cliente().requisitos("USD", "es");
    expect(JSON.stringify(tipos)).not.toMatch(/validators|transferwise|validationAsync/);
  });
});

describe("la URL: sin token y solo con una moneda ISO", () => {
  it("pide USD de origen, la moneda y el importe de referencia; sin cabecera de autorización", async () => {
    await cliente().requisitos("MXN", "es");
    expect(wise.peticiones[0]).toMatchObject({
      metodo: "GET",
      ruta: "/v1/account-requirements?source=USD&target=MXN&sourceAmount=100",
    });
  });

  it("una moneda que no es ISO no llega a la red", async () => {
    const c = cliente();
    for (const m of ["mxn", "XXXX", "MX", "../v1", "ABC&x=1", "ZZZ"]) {
      await expect(c.requisitos(m, "es")).rejects.toBeInstanceOf(MonedaNoValida);
    }
    expect(wise.peticiones).toEqual([]);
  });

  it("un tipo de cuenta con forma imposible tampoco", async () => {
    await expect(cliente().refrescar("USD", "es", "aba?x", {})).rejects.toBeInstanceOf(
      TipoCuentaNoValido,
    );
    expect(wise.peticiones).toEqual([]);
  });
});

describe("el refresco", () => {
  it("con la dirección en EE. UU., Wise pide además el estado", async () => {
    const c = cliente();
    const antes = await c.requisitos("USD", "es");
    expect(claves(antes, "aba")).not.toContain("address.state");
    const despues = await c.refrescar("USD", "es", "aba", {
      legalType: "PRIVATE",
      "address.country": "US",
    });
    expect(claves(despues, "aba")).toContain("address.state");
    expect(wise.peticiones.at(-1)).toMatchObject({
      metodo: "POST",
      cuerpo: { type: "aba", details: { legalType: "PRIVATE", address: { country: "US" } } },
    });
  });

  it("anidar: las claves con punto van anidadas, como las espera Wise", () => {
    expect(
      anidar({ "address.country": "US", "address.state": "TX", legalType: "PRIVATE" }),
    ).toEqual({ address: { country: "US", state: "TX" }, legalType: "PRIVATE" });
  });
});

describe("las monedas que se pueden recibir en cada país (/v1/currencies)", () => {
  it("la moneda del país primero; y solo códigos de país de verdad", async () => {
    const m = await cliente().monedasPorPais();
    expect(m.get("MX")).toEqual(["MXN", "EUR", "USD"]);
    expect(m.get("US")).toEqual(["USD", "EUR"]);
    expect(m.get("AU")?.[0]).toBe("AUD");
    expect(m.get("ES")).toEqual(["EUR", "GBP", "USD"]);
    expect(m.get("CO")).toEqual(["COP"]);
    expect([...m.keys()].every((k) => /^[A-Z]{2}$/.test(k))).toBe(true);
    expect(wise.peticiones[0]).toMatchObject({ metodo: "GET", ruta: "/v1/currencies" });
  });
});

describe("la caché: un día, y un fallo no se guarda", () => {
  it("la segunda vez no pregunta; pasado un día, sí", async () => {
    let t = 1_000_000;
    const c = cliente({ ahora: () => t });
    await c.requisitos("EUR", "es");
    await c.requisitos("EUR", "es");
    expect(wise.peticiones).toHaveLength(1);
    await c.requisitos("EUR", "en");
    expect(wise.peticiones).toHaveLength(2);
    t += WISE_CACHE_MS + 1;
    await c.requisitos("EUR", "es");
    expect(wise.peticiones).toHaveLength(3);
  });

  it("un fallo no se queda: al volver Wise, se pregunta otra vez", async () => {
    const c = cliente();
    wise.modo = "caido";
    await expect(c.requisitos("GBP", "es")).rejects.toBeInstanceOf(WiseNoDisponible);
    wise.modo = "normal";
    await expect(c.requisitos("GBP", "es")).resolves.toHaveLength(3);
  });
});

describe("cualquier fallo es «no disponible», y sin el cuerpo", () => {
  it.each([
    ["caido", /HTTP 503/],
    ["basura", /sin JSON/],
    ["enorme", /demasiado grande/],
  ] as const)("%s", async (modo, motivo) => {
    wise.modo = modo;
    const e = await cliente()
      .requisitos("AUD", "es")
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WiseNoDisponible);
    expect((e as Error).message).toMatch(motivo);
    expect((e as Error).message).not.toMatch(/html|xxxx/);
  });

  it("lento: corta por su tiempo máximo", async () => {
    wise.modo = "lento";
    const e = await cliente({ timeoutMs: 200 })
      .monedasPorPais()
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WiseNoDisponible);
    expect((e as Error).message).toMatch(/tiempo agotado/);
  });

  it("una forma que no se entiende también (un tipo de campo desconocido, una regex rota)", () => {
    const campo = (extra: Record<string, unknown>) => [
      {
        type: "t",
        title: "T",
        fields: [{ name: "n", group: [{ key: "k", name: "k", ...extra }] }],
      },
    ];
    expect(() => leerRequisitos(campo({ type: "date" }))).toThrow(RespuestaWiseInvalida);
    expect(() => leerRequisitos(campo({ type: "text", validationRegexp: "([" }))).toThrow(
      RespuestaWiseInvalida,
    );
    expect(() => leerRequisitos(campo({ type: "select", valuesAllowed: [] }))).toThrow(
      RespuestaWiseInvalida,
    );
    expect(() => leerRequisitos({ no: "lista" })).toThrow(RespuestaWiseInvalida);
  });

  it("todas las respuestas guardadas se leen sin error (las regex compilan)", () => {
    for (const f of [
      "requisitos-EUR-es.json",
      "requisitos-USD-es.json",
      "requisitos-USD-en.json",
      "requisitos-MXN-es.json",
      "requisitos-GBP-es.json",
      "requisitos-AUD-es.json",
      "refresco-USD-aba-US-es.json",
    ]) {
      expect(leerRequisitos(fixtureWise(f)).length, f).toBeGreaterThan(0);
    }
  });
});

describe("WISE_API_URL: lista cerrada de hosts", () => {
  it("admite producción y su sandbox; nada más (ni el sandbox antiguo, ni otro host)", () => {
    // El resto de variables puede faltar: lo que se mira es si ESTA sale en los errores.
    const rechaza = (h: string) => {
      const r = leerEnv({ WISE_API_URL: h });
      return !r.success && r.error.issues.some((i) => i.path[0] === "WISE_API_URL");
    };
    for (const h of VALORES_HOST_WISE) expect(rechaza(h), h).toBe(false);
    for (const h of [
      "https://api.sandbox.transferwise.tech",
      "https://api.wise.com.evil.example",
      "http://api.wise.com",
      "https://api.wise.com/",
    ]) {
      expect(rechaza(h), h).toBe(true);
    }
  });
});
