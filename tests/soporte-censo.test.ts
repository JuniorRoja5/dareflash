/**
 * EL CORREO DE SOPORTE EN CADA «ESCRÍBENOS» (PBC, decisión de Junior del 12 dic).
 *
 * La app decía «escríbenos» en una veintena de frases y no había NINGUNA dirección en ningún sitio. Con el
 * borrado de cuenta dejó de ser un detalle: el equipo, las empresas, un saldo en revisión o una cuenta
 * suspendida solo pueden pedir que se borre su cuenta escribiendo. Lo que se fija aquí:
 *
 *  - CENSO: ninguna frase de los diccionarios (es, en, de; también los plurales) ni de las frases del panel
 *    que la persona lee tal cual (`FRASE_RECHAZO`) pide escribir sin el hueco `{soporte}`. El hueco es la
 *    marca que se comprueba: lo pinta `TextoConSoporte` (enlace) o `conCorreoDeSoporte` (texto).
 *  - Una frase con hueco lo lleva en los TRES idiomas (si no, en uno se pide escribir sin decir adónde).
 *  - El pseudo-idioma no lo estropea, y `t()` lo deja intacto: lo rellena quien pinta, nunca `t`.
 *  - La parte pura (`lib/soporte`): el corte de la frase, el relleno en texto y el `mailto:`.
 *  - La API (`textosApi`) y los correos (el adaptador, al enviar) salen con la DIRECCIÓN, nunca con el
 *    hueco; y la variable es obligatoria y un correo (`env`).
 *
 * Para romperlo: añadir un «Escríbenos.» suelto a cualquier frase de `es.ts` → rojo con su clave.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/config/env", () => ({
  env: { SOPORTE_EMAIL: "soporte@ejemplo.test", NODE_ENV: "development" },
}));

import { FRASE_RECHAZO } from "@/config/constants";
import { HUECO_SOPORTE, mailtoSoporte, rellenarSoporte, trozosConSoporte } from "@/lib/soporte";
import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";
import { crearT } from "@/textos/plantilla";
import { pseudoDiccionario } from "@/textos/pseudo";

/**
 * LAS FORMAS DE PEDIR QUE NOS ESCRIBAN, en los tres idiomas. Abierta hacia arriba: una forma nueva se
 * añade aquí. «Contesta a este correo» NO entra: dentro de un correo, la respuesta ya llega a alguien.
 */
const PIDE_ESCRIBIR = [
  /escr[ií]benos/i,
  /cont[aá]ctanos/i,
  /ponte en contacto/i,
  /write to us/i,
  /get in touch/i,
  /contact us/i,
  /email us/i,
  /reach out/i,
  /schreib\w* uns/i,
  /kontaktier/i,
];

type Fila = { idioma: string; clave: string; texto: string };

function frases(idioma: string, dic: Record<string, unknown>): Fila[] {
  const filas: Fila[] = [];
  for (const [espacio, claves] of Object.entries(dic)) {
    if (espacio === "__idioma") continue;
    for (const [clave, valor] of Object.entries(claves as Record<string, unknown>)) {
      const textos =
        typeof valor === "string" ? [valor] : Object.values(valor as Record<string, string>);
      for (const texto of textos) filas.push({ idioma, clave: `${espacio}.${clave}`, texto });
    }
  }
  return filas;
}

const TODAS = [...frases("es", es), ...frases("en", en), ...frases("de", de)];

describe("ninguna frase pide escribir sin decir adónde", () => {
  it("las que piden escribir llevan {soporte}, en los tres idiomas", () => {
    const sinHueco = TODAS.filter(
      (f) => PIDE_ESCRIBIR.some((r) => r.test(f.texto)) && !f.texto.includes(HUECO_SOPORTE),
    ).map((f) => `${f.idioma}:${f.clave}`);
    expect(sinHueco).toEqual([]);
  });

  it("el censo ve algo: hay frases con hueco en los tres idiomas (si no, no mediría nada)", () => {
    for (const idioma of ["es", "en", "de"]) {
      const n = TODAS.filter((f) => f.idioma === idioma && f.texto.includes(HUECO_SOPORTE)).length;
      expect(n).toBeGreaterThanOrEqual(19);
    }
  });

  it("una frase con hueco lo lleva en los tres idiomas", () => {
    const conHueco = (idioma: string) =>
      new Set(
        TODAS.filter((f) => f.idioma === idioma && f.texto.includes(HUECO_SOPORTE)).map(
          (f) => f.clave,
        ),
      );
    const enEs = [...conHueco("es")].sort();
    expect([...conHueco("en")].sort()).toEqual(enEs);
    expect([...conHueco("de")].sort()).toEqual(enEs);
  });

  it("las frases del panel que la persona lee tal cual (FRASE_RECHAZO) también", () => {
    const sinHueco = Object.entries(FRASE_RECHAZO)
      .filter(([, t]) => PIDE_ESCRIBIR.some((r) => r.test(t)) && !t.includes(HUECO_SOPORTE))
      .map(([k]) => k);
    expect(sinHueco).toEqual([]);
  });

  it("el censo muerde: una frase suelta que pide escribir se detecta", () => {
    for (const suelta of ["Si falla, escríbenos.", "Get in touch.", "Schreib uns."]) {
      expect(PIDE_ESCRIBIR.some((r) => r.test(suelta))).toBe(true);
    }
  });
});

describe("el hueco viaja intacto hasta quien pinta", () => {
  it("`t()` lo deja tal cual (no es un parámetro: ni se pasa ni se olvida)", () => {
    const t = crearT(es.correos, "es");
    expect(t("bajaHecha_noHasSido")).toContain(HUECO_SOPORTE);
  });

  it("el pseudo-idioma lo respeta", () => {
    const xx = pseudoDiccionario(es);
    expect(xx.correos.bajaHecha_noHasSido).toContain(HUECO_SOPORTE);
  });
});

describe("lib/soporte (puro)", () => {
  const EMAIL = "soporte@ejemplo.test";

  it("corta la frase donde va la dirección: por el hueco y por la dirección ya puesta", () => {
    expect(trozosConSoporte("Escríbenos a {soporte} y lo vemos.", EMAIL)).toEqual([
      "Escríbenos a ",
      { soporte: true },
      " y lo vemos.",
    ]);
    expect(trozosConSoporte(`Escríbenos a ${EMAIL}.`, EMAIL)).toEqual([
      "Escríbenos a ",
      { soporte: true },
      ".",
    ]);
    expect(trozosConSoporte("Sin dirección.", EMAIL)).toEqual(["Sin dirección."]);
    expect(trozosConSoporte("{soporte}", EMAIL)).toEqual([{ soporte: true }]);
  });

  it("rellena en texto todas las apariciones", () => {
    expect(rellenarSoporte("a {soporte} b {soporte}", EMAIL)).toBe(`a ${EMAIL} b ${EMAIL}`);
  });

  it("el mailto lleva el asunto codificado", () => {
    expect(mailtoSoporte(EMAIL, "Borrar mi cuenta")).toBe(
      `mailto:${EMAIL}?subject=Borrar%20mi%20cuenta`,
    );
  });
});

describe("lo que sale de la pantalla lleva la dirección, no el hueco", () => {
  it("la API: `textosApi` la rellena (también lo que compone `frase`)", async () => {
    const { frase, textosApi } = await import("@/server/http/textos-api");
    const t = await textosApi(new Request("https://x.test/api/cuenta/borrar"));
    expect(t("bajaRechazo_ES_EMPRESA")).toBe(
      "Esta cuenta lleva una empresa y no se borra desde aquí. Escríbenos a soporte@ejemplo.test y lo hacemos contigo.",
    );
    expect(frase(t, { clave: "publicidadTipoNegocioDesconocido" })).toContain(
      "soporte@ejemplo.test",
    );
    // Una frase sin hueco sale igual.
    expect(t("bajaClaveIncorrecta")).toBe(es.api.bajaClaveIncorrecta);
  });

  it("un correo: el adaptador la rellena al enviar, en el asunto, el texto y el HTML", async () => {
    const { getEmailAdapter } = await import("@/server/email/adapter");
    const salida: string[] = [];
    vi.spyOn(console, "info").mockImplementation((m: string) => void salida.push(m));
    const adaptador = await getEmailAdapter(); // NODE_ENV de desarrollo: el de consola
    await adaptador.send({
      to: "a@x.test",
      subject: "Asunto {soporte}",
      text: "Si no has sido tú, escríbenos a {soporte}.",
      html: "<p>{soporte}</p>",
    });
    expect(salida.join("\n")).toContain("Asunto soporte@ejemplo.test");
    expect(salida.join("\n")).toContain("escríbenos a soporte@ejemplo.test.");
    expect(salida.join("\n")).not.toContain(HUECO_SOPORTE);
  });
});

describe("SOPORTE_EMAIL es obligatoria y un correo", () => {
  // Lo mínimo que el esquema exige, sin escribir ningún valor con forma de credencial.
  const base = async () => {
    const { falso } = await import("./helpers/valores-falsos");
    return {
      APP_URL: "https://x.test",
      DATABASE_URL: "mysql://u@h/b",
      AUTH_SECRET: falso("soporte-censo-auth").padEnd(40, "0"),
      BUNNY_STREAM_LIBRARY_ID: "1",
      BUNNY_STREAM_API_KEY: falso("soporte-censo-bunny"),
      BUNNY_CDN_HOSTNAME: "cdn.x.test",
      BUNNY_TOKEN_AUTH_KEY: falso("soporte-censo-token"),
    };
  };

  it("sin ella no valida, con un valor que no es un correo tampoco, con un correo sí", async () => {
    // El esquema REAL (arriba, `env` está doblado para `textosApi` y el correo).
    const { leerEnv } = await vi.importActual<typeof import("@/config/env")>("@/config/env");
    const b = await base();
    const sin = leerEnv(b);
    expect(sin.success).toBe(false);
    expect(sin.error?.issues.some((i) => i.path[0] === "SOPORTE_EMAIL")).toBe(true);
    expect(leerEnv({ ...b, SOPORTE_EMAIL: "no-es-un-correo" }).success).toBe(false);
    expect(leerEnv({ ...b, SOPORTE_EMAIL: "soporte@ejemplo.test" }).success).toBe(true);
  });
});
