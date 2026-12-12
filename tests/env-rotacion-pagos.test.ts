/**
 * LAS CLAVES DE PAGOS QUE NO PUEDEN CONVIVIR (PRS), con el esquema REAL de `env` (`leerEnv`): una
 * configuración a medias NO ARRANCA, y el mensaje nombra la variable sin enseñar su valor.
 *
 *  - `PAGOS_SECRET_ANTERIOR` igual que `PAGOS_SECRET` → no arranca;
 *  - `PAGOS_SECRET_ANTERIOR` sin `PAGOS_HUELLA_SECRET` → no arranca (rotar cambiaría todas las huellas);
 *  - `PAGOS_SECRET_ANTERIOR` sin `PAGOS_SECRET` → no arranca;
 *  - claves de huella anteriores sin la actual, o con la actual dentro → no arranca;
 *  - la lista se parte por comas y cada clave tiene su mínimo;
 *  - y las configuraciones buenas (sin rotar, rotando, con la huella cambiada) arrancan.
 *
 * Para romperlo: quitar una regla de `reglasDeRotacion` (rojo su caso).
 */
import { describe, expect, it } from "vitest";

import { leerEnv } from "../src/config/env";

import { falso } from "./helpers/valores-falsos";

const BASE = {
  APP_URL: "https://ejemplo.test",
  SOPORTE_EMAIL: "soporte@ejemplo.test",
  DATABASE_URL: falso("database-url-rotacion"),
  AUTH_SECRET: falso("auth-secret-rotacion"),
  BUNNY_STREAM_LIBRARY_ID: "1",
  BUNNY_STREAM_API_KEY: falso("bunny-api-rotacion"),
  BUNNY_CDN_HOSTNAME: "cdn.ejemplo.test",
  BUNNY_TOKEN_AUTH_KEY: falso("bunny-token-rotacion"),
};
const VIEJA = falso("prs-env-clave-vieja");
const NUEVA = falso("prs-env-clave-nueva");
const HUELLA_NUEVA = falso("prs-env-huella-nueva");

/** Los fallos de la fuente, como `variable: mensaje`. Vacío = arranca. */
function fallos(fuente: Record<string, string>): string[] {
  const r = leerEnv({ ...BASE, ...fuente });
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

describe("arranca", () => {
  it("sin rotar (solo PAGOS_SECRET), rotando bien, y con la clave de huella cambiada", () => {
    expect(fallos({ PAGOS_SECRET: VIEJA })).toEqual([]);
    expect(
      fallos({ PAGOS_SECRET: NUEVA, PAGOS_SECRET_ANTERIOR: VIEJA, PAGOS_HUELLA_SECRET: VIEJA }),
    ).toEqual([]);
    expect(
      fallos({
        PAGOS_SECRET: NUEVA,
        PAGOS_HUELLA_SECRET: HUELLA_NUEVA,
        PAGOS_HUELLA_SECRETS_ANTERIORES: ` ${VIEJA} ,`,
      }),
    ).toEqual([]);
  });

  it("la lista de huellas anteriores se parte por comas, sin espacios ni huecos", () => {
    const r = leerEnv({
      ...BASE,
      PAGOS_SECRET: NUEVA,
      PAGOS_HUELLA_SECRET: HUELLA_NUEVA,
      PAGOS_HUELLA_SECRETS_ANTERIORES: `${VIEJA}, ${NUEVA},,`,
    });
    expect(r.success && r.data.PAGOS_HUELLA_SECRETS_ANTERIORES).toEqual([VIEJA, NUEVA]);
    // Sin la variable, una lista vacía (nunca `undefined`).
    const sin = leerEnv({ ...BASE });
    expect(sin.success && sin.data.PAGOS_HUELLA_SECRETS_ANTERIORES).toEqual([]);
  });
});

describe("no arranca, y dice por qué sin enseñar la clave", () => {
  const casos: Array<[string, Record<string, string>, RegExp]> = [
    [
      "ANTERIOR igual que la actual",
      { PAGOS_SECRET: VIEJA, PAGOS_SECRET_ANTERIOR: VIEJA, PAGOS_HUELLA_SECRET: VIEJA },
      /^PAGOS_SECRET_ANTERIOR: es igual que PAGOS_SECRET/,
    ],
    [
      "ANTERIOR sin PAGOS_HUELLA_SECRET",
      { PAGOS_SECRET: NUEVA, PAGOS_SECRET_ANTERIOR: VIEJA },
      /^PAGOS_SECRET_ANTERIOR: rotar PAGOS_SECRET exige fijar antes PAGOS_HUELLA_SECRET/,
    ],
    [
      "ANTERIOR sin PAGOS_SECRET",
      { PAGOS_SECRET_ANTERIOR: VIEJA, PAGOS_HUELLA_SECRET: VIEJA },
      /^PAGOS_SECRET_ANTERIOR: sin PAGOS_SECRET/,
    ],
    [
      "huellas anteriores sin PAGOS_HUELLA_SECRET",
      { PAGOS_SECRET: NUEVA, PAGOS_HUELLA_SECRETS_ANTERIORES: VIEJA },
      /^PAGOS_HUELLA_SECRETS_ANTERIORES: con claves de huella anteriores/,
    ],
    [
      "la clave de huella actual dentro de la lista",
      {
        PAGOS_SECRET: NUEVA,
        PAGOS_HUELLA_SECRET: HUELLA_NUEVA,
        PAGOS_HUELLA_SECRETS_ANTERIORES: `${VIEJA},${HUELLA_NUEVA}`,
      },
      /^PAGOS_HUELLA_SECRETS_ANTERIORES: contiene la clave actual/,
    ],
    [
      "una clave de la lista demasiado corta",
      {
        PAGOS_SECRET: NUEVA,
        PAGOS_HUELLA_SECRET: HUELLA_NUEVA,
        PAGOS_HUELLA_SECRETS_ANTERIORES: falso("prs-env-corta", 10),
      },
      /^PAGOS_HUELLA_SECRETS_ANTERIORES\.0: /,
    ],
  ];

  it.each(casos)("%s", (_nombre, fuente, esperado) => {
    const f = fallos(fuente);
    expect(
      f.some((l) => esperado.test(l)),
      f.join("\n"),
    ).toBe(true);
    // Ningún mensaje lleva el valor de una clave.
    for (const valor of Object.values(fuente)) {
      if (valor.length >= 32) expect(f.join("\n")).not.toContain(valor);
    }
  });
});
