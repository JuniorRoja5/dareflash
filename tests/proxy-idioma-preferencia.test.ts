/**
 * LA RAÍZ `/` POR PREFERENCIA, Y NADA MÁS (Fase 11 · P5c1).
 *
 *  1. Sin preferencia, la raíz va adonde iba (escritorio → `/inicio`, móvil → `/feed`), mande lo que
 *     mande `Accept-Language` o la IP. Nunca se elige idioma por el navegador.
 *  2. Con la cookie `df-idioma-pref` de un idioma SERVIDO, `/` → `/<idioma>/inicio` (o `/feed`). Con
 *     una inválida (fuera del catálogo, o no servida), como si no hubiera.
 *  3. NINGUNA OTRA URL se redirige por preferencia: todas las de hoy, con la cookie puesta, responden
 *     sin redirigir y en el idioma de su URL. `/en` (raíz CON prefijo) sigue su URL, no la preferencia.
 *  4. La respuesta de la raíz varía también por `Cookie` y no se cachea.
 *  5. En desarrollo se sirve todo el catálogo; en producción, los publicados (desde la P5c2, los tres;
 *     uno no publicado —simulado— sigue dando 404).
 *
 * Para romperlo: leer `accept-language` en el proxy (rojo 1), no validar la cookie (rojo 2), redirigir
 * otra URL por preferencia (rojo 3), quitar `Cookie` del `Vary` (rojo 4), servir `en` en producción (5).
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

import { getRedirectUrl } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({ entorno: "production", publicados: null as string[] | null }));
vi.mock("@/config/env", () => ({
  env: {
    get NODE_ENV() {
      return H.entorno;
    },
  },
}));

vi.mock("@/config/constants", async (original) => {
  const real = await original<typeof import("../src/config/constants")>();
  return {
    ...real,
    // Los publicados de VERDAD (desde la P5c2, los tres), salvo donde un caso simula uno que no lo
    // está (`H.publicados = ["es"]`): la regla de «no servido» tiene que seguir mordiendo para el día
    // que llegue un cuarto idioma.
    get IDIOMAS_PUBLICADOS() {
      return H.publicados ?? real.IDIOMAS_PUBLICADOS;
    },
  };
});

import { proxy } from "../src/proxy";

const BASE = "https://plataforma.test";
const ESCRITORIO =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150 Safari/537.36";
const MOVIL =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";

function peticion(ruta: string, cabeceras: Record<string, string> = {}): NextRequest {
  return new NextRequest(`${BASE}${ruta}`, {
    headers: new Headers({ "user-agent": ESCRITORIO, ...cabeceras }),
  });
}
const destino = (res: ReturnType<typeof proxy>): string | null => {
  const u = getRedirectUrl(res);
  return u ? new URL(u).pathname : null;
};

/** Las URL de HOY (como `proxy-idioma`): cada page.tsx fuera del panel y la API. */
function urlsDeHoy(): string[] {
  const raiz = path.join(process.cwd(), "src", "app");
  const fuera = new Set(["panel", "api"]);
  const urls: string[] = [];
  const recorrer = (dir: string, segs: string[]) => {
    for (const n of readdirSync(dir)) {
      const p = path.join(dir, n);
      if (statSync(p).isDirectory()) {
        if (segs.length === 0 && fuera.has(n)) continue;
        const seg = /^\(.*\)$/.test(n) ? null : /^\[.*\]$/.test(n) ? "muestra-1" : n;
        recorrer(p, seg === null ? segs : [...segs, seg]);
      } else if (n === "page.tsx") {
        urls.push(`/${segs.join("/")}`);
      }
    }
  };
  recorrer(raiz, []);
  return urls.filter((u) => u !== "/");
}

beforeEach(() => {
  H.entorno = "production";
  H.publicados = null;
});

describe("1 · sin preferencia, la raíz va adonde iba: nunca por el navegador", () => {
  it.each([
    ["escritorio", ESCRITORIO, "/inicio"],
    ["móvil", MOVIL, "/feed"],
  ])("%s → %s", (_n, ua, esperado) => {
    expect(destino(proxy(peticion("/", { "user-agent": ua })))).toBe(esperado);
  });

  it("`Accept-Language: en` no cambia nada, ni en desarrollo con `en` servido", () => {
    for (const entorno of ["production", "development"]) {
      H.entorno = entorno;
      const res = proxy(peticion("/", { "accept-language": "en-US,en;q=0.9,de;q=0.8" }));
      expect(destino(res), entorno).toBe("/inicio");
    }
  });
});

describe("2 · con preferencia servida, la raíz va a su idioma; inválida = sin preferencia", () => {
  beforeEach(() => {
    H.entorno = "development";
  });

  it.each([
    ["en", ESCRITORIO, "/en/inicio"],
    ["de", MOVIL, "/de/feed"],
    ["es", ESCRITORIO, "/inicio"],
  ])("df-idioma-pref=%s → %s", (pref, ua, esperado) => {
    const res = proxy(peticion("/", { "user-agent": ua, cookie: `df-idioma-pref=${pref}` }));
    expect(destino(res)).toBe(esperado);
  });

  it("y la query de la raíz se conserva", () => {
    const res = proxy(peticion("/?ref=abc", { cookie: "df-idioma-pref=en" }));
    expect(getRedirectUrl(res)).toBe(`${BASE}/en/inicio?ref=abc`);
  });

  it.each(["fr", "EN", "xx", "", "../en", "en-US", "esp"])(
    "una cookie inválida («%s») se ignora: castellano, como hoy",
    (pref) => {
      const res = proxy(peticion("/", { cookie: `df-idioma-pref=${pref}` }));
      expect(destino(res)).toBe("/inicio");
    },
  );

  it("en producción, con `en` publicado (P5c2), la preferencia `en` lleva a /en/inicio", () => {
    H.entorno = "production";
    expect(destino(proxy(peticion("/", { cookie: "df-idioma-pref=en" })))).toBe("/en/inicio");
  });

  it("un idioma NO publicado en producción (simulado) no es preferencia: la raíz va a /inicio", () => {
    H.entorno = "production";
    H.publicados = ["es"];
    expect(destino(proxy(peticion("/", { cookie: "df-idioma-pref=en" })))).toBe("/inicio");
  });
});

describe("3 · NINGUNA otra URL se redirige por preferencia", () => {
  it("el censo encuentra las páginas (si no, no probaría nada)", () => {
    expect(urlsDeHoy().length).toBeGreaterThan(30);
  });

  it("todas las de hoy, con `df-idioma-pref=en` y `en` servido, ni redirigen ni cambian de idioma", () => {
    H.entorno = "development";
    const redirigidas: string[] = [];
    for (const url of urlsDeHoy()) {
      // `/crear` sin sesión va a /entrar (el gate de siempre): se le da sesión para mirar solo el idioma.
      const res = proxy(
        peticion(url, { cookie: "df-idioma-pref=en; df_session=algo", "accept-language": "en" }),
      );
      if (getRedirectUrl(res) !== null) redirigidas.push(url);
      const idioma = res.headers.get("x-middleware-request-x-df-idioma");
      if (idioma !== "es") redirigidas.push(`${url} (${idioma})`);
    }
    expect(redirigidas).toEqual([]);
  });

  it("`/en` (la raíz CON prefijo) sigue su URL aunque la preferencia sea `de`", () => {
    H.entorno = "development";
    expect(destino(proxy(peticion("/en", { cookie: "df-idioma-pref=de" })))).toBe("/en/inicio");
  });
});

describe("4 · la raíz no se cachea y varía por dispositivo Y por cookie", () => {
  it("Cache-Control: no-store; Vary: User-Agent, Cookie", () => {
    const res = proxy(peticion("/", { cookie: "df-idioma-pref=en" }));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("vary")).toMatch(/User-Agent/);
    expect(res.headers.get("vary")).toMatch(/Cookie/);
  });
});

describe("5 · servidos: en desarrollo, todo el catálogo; en producción, los publicados", () => {
  it("desarrollo: /en/feed y /de/retos se reescriben con su idioma", () => {
    H.entorno = "development";
    for (const [url, idioma] of [
      ["/en/feed", "en"],
      ["/de/retos", "de"],
    ]) {
      const res = proxy(peticion(url!));
      expect(res.headers.get("x-middleware-request-x-df-idioma")).toBe(idioma);
      expect(getRedirectUrl(res)).toBeNull();
    }
  });

  it("producción (P5c2): /en/feed y /de/feed se sirven, con su idioma y sin redirigir", () => {
    for (const [url, idioma] of [
      ["/en/feed", "en"],
      ["/de/feed", "de"],
    ]) {
      const res = proxy(peticion(url!));
      expect(res.headers.get("x-middleware-request-x-df-idioma")).toBe(idioma);
      expect(res.headers.get("x-middleware-rewrite")).not.toContain("/_no-existe");
      expect(getRedirectUrl(res)).toBeNull();
    }
  });

  it("producción con un idioma NO publicado (simulado): su prefijo da 404", () => {
    H.publicados = ["es"];
    const res = proxy(peticion("/en/feed"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/_no-existe");
  });
});
