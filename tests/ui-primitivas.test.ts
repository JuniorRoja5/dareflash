/**
 * Primitivas de DareFlash — logica PURA con dientes. Ata los dos invariantes de producto que no
 * pueden depender de que alguien se acuerde: el umbral de las 24 h de la cuenta atras
 * (--df-time <-> --df-alarm) en los dos sentidos, y que el oro (--df-rank) solo salga en el podio.
 * Romper cualquiera de los predicados pone estos tests en rojo.
 */
import { describe, expect, it } from "vitest";

import {
  botonTokens,
  type BotonVariante,
  destinoActivo,
  destinosDe,
  esCuentaAtrasCritica,
  formatearCuentaAtras,
  NAV_DESTINOS,
  NAV_ESCRITORIO,
  NAV_MOVIL,
  tokenCuentaAtras,
  tokenPuesto,
  UMBRAL_ALARMA_MS,
} from "../src/components/ui/logic";
import { formatearImporte } from "../src/lib/formato";
import { CTA_USUARIO } from "../src/lib/cta-principal";
import { es } from "../src/textos/es";
import { crearT } from "../src/textos/plantilla";

const H = 60 * 60 * 1000;

describe("cuenta atras: umbral de 24 h (--df-time <-> --df-alarm)", () => {
  it("por ENCIMA de 24 h -> time; justo por DEBAJO -> alarm (los dos sentidos)", () => {
    expect(tokenCuentaAtras(UMBRAL_ALARMA_MS + 1)).toBe("time");
    expect(tokenCuentaAtras(UMBRAL_ALARMA_MS - 1)).toBe("alarm");
  });

  it("en el limite EXACTO de 24 h todavia es time (no critico)", () => {
    expect(esCuentaAtrasCritica(UMBRAL_ALARMA_MS)).toBe(false);
    expect(tokenCuentaAtras(UMBRAL_ALARMA_MS)).toBe("time");
  });

  it("agotado (<= 0) es alarm", () => {
    expect(tokenCuentaAtras(0)).toBe("alarm");
    expect(tokenCuentaAtras(-5000)).toBe("alarm");
  });

  it("el token de la cuenta atras SOLO es time o alarm (nunca money/rank/action/ok)", () => {
    const casos = [-1, 0, 1, 10_000, UMBRAL_ALARMA_MS - 1, UMBRAL_ALARMA_MS, 10 * UMBRAL_ALARMA_MS];
    for (const ms of casos) expect(["time", "alarm"]).toContain(tokenCuentaAtras(ms));
  });
});

describe("cuenta atras: formato con cifras tabulares", () => {
  // Las palabras salen del diccionario (`cuentaAtras.diasHoras`), con la `t` de verdad: así este caso
  // fija también que la plantilla castellana dice lo de siempre.
  const t = crearT(es.cuentaAtras, "es");
  const DIAS_HORAS = (dias: number, horas: string) => t("diasHoras", { n: dias, horas });

  it(">=24 h -> 'N d HH h'; <24 h -> HH:MM:SS; agotado -> 00:00:00", () => {
    expect(formatearCuentaAtras(6 * 24 * H + 4 * H, DIAS_HORAS)).toBe("6 d 04 h");
    expect(formatearCuentaAtras(2 * H + 41 * 60 * 1000 + 9 * 1000, DIAS_HORAS)).toBe("02:41:09");
    expect(formatearCuentaAtras(45 * 1000, DIAS_HORAS)).toBe("00:00:45");
    expect(formatearCuentaAtras(0, DIAS_HORAS)).toBe("00:00:00");
    expect(formatearCuentaAtras(-1, DIAS_HORAS)).toBe("00:00:00");
  });
});

describe("fila de puesto: el oro (--df-rank) SOLO en el podio", () => {
  it("1/2/3 -> rank; 4+, 0 y no-enteros -> neutral (los dos sentidos)", () => {
    expect(tokenPuesto(1)).toBe("rank");
    expect(tokenPuesto(2)).toBe("rank");
    expect(tokenPuesto(3)).toBe("rank");
    expect(tokenPuesto(4)).toBe("neutral");
    expect(tokenPuesto(20)).toBe("neutral");
    expect(tokenPuesto(0)).toBe("neutral");
    expect(tokenPuesto(1.5)).toBe("neutral");
  });
});

describe("importe: money en USD, formato en-US", () => {
  it("centimos -> $ con miles por coma y dos decimales", () => {
    expect(formatearImporte(125000, "es", "USD")).toBe("$1,250.00");
    expect(formatearImporte(2500, "es", "USD")).toBe("$25.00");
    expect(formatearImporte(0, "es", "USD")).toBe("$0.00");
  });
});

describe("boton: mapa variante -> tokens", () => {
  it("principal -> relleno action con TEXTO NEGRO (void); peligro -> relleno alarm", () => {
    expect(botonTokens("principal")).toEqual({ fondo: "action", texto: "void", filete: false });
    expect(botonTokens("peligro")).toEqual({ fondo: "alarm", texto: "void", filete: false });
  });

  it("secundario lleva filete sin relleno; fantasma no lleva ni relleno ni filete", () => {
    expect(botonTokens("secundario")).toEqual({ fondo: null, texto: "text", filete: true });
    expect(botonTokens("fantasma")).toEqual({ fondo: null, texto: "text", filete: false });
  });

  it("INVARIANTE: todo boton con relleno semantico lleva texto negro (void), nunca blanco", () => {
    const variantes: BotonVariante[] = ["principal", "secundario", "fantasma", "peligro"];
    for (const v of variantes) {
      const t = botonTokens(v);
      if (t.fondo !== null) expect(t.texto).toBe("void");
    }
  });
});

describe("navegacion: catalogo canonico de destinos", () => {
  it("once destinos, orden y claves exactos (reordenar o perder uno cae en rojo)", () => {
    expect(NAV_DESTINOS.map((d) => d.clave)).toEqual([
      "inicio",
      "feed",
      "retos",
      "crear",
      "ranking",
      "destacados",
      "perfil",
      "puntos",
      "referidos",
      // La puerta al VIP, la última del participante: no es un sitio al que se va a menudo, es una compra.
      "vip",
      // La cuenta de una EMPRESA (Fase 9, P2): solo está en sus listas (ver `empresa-shell`).
      "cuenta",
    ]);
  });

  it("nombres y rutas exactos", () => {
    // `crear` es el [+], el CTA principal: su texto y su ruta son los de `ctaPrincipal` para el
    // no-admin, no un literal propio del catálogo (ver tests/cta-principal.test.ts).
    // Desde la P5b1 el NOMBRE de cada destino vive en los textos (`nav.destino_<clave>`); se fija igual.
    expect(NAV_DESTINOS.map((d) => es.nav[`destino_${d.clave}`])).toEqual([
      "Inicio",
      "Feed",
      "Retos",
      es.cta[CTA_USUARIO.clave],
      "Ranking",
      // El NOMBRE es "Boost" (la palabra del producto) y la RUTA es /destacados (lo que lista). Que
      // no coincidan es deliberado: nadie busca "destacados" en un menú, buscan Boost.
      "Boost",
      "Perfil",
      "Puntos",
      "Referidos",
      // Imperativo y con el nombre del plan: "VIP" a secas no dice que se pueda comprar, y quien
      // ya lo es entra por la misma puerta (es donde ve su estado y puede darse de baja).
      "Hazte VIP Mythic",
      "Cuenta",
    ]);
    expect(NAV_DESTINOS.map((d) => d.href)).toEqual([
      "/inicio",
      "/feed",
      "/retos",
      CTA_USUARIO.href,
      "/ranking",
      "/destacados",
      "/perfil",
      "/puntos",
      "/referidos",
      "/vip",
      "/empresa/cuenta",
    ]);
  });

  it("hay UN unico destino central (el [+] = crear)", () => {
    const centrales = NAV_DESTINOS.filter((d) => "central" in d && d.central).map((d) => d.clave);
    expect(centrales).toEqual(["crear"]);
  });
});

describe("navegacion: subsets divergentes movil/escritorio (con dientes)", () => {
  it("escritorio: descubrir (+ Boost) y luego lo mio, SIN Crear (es el CTA de la barra)", () => {
    expect(destinosDe(NAV_ESCRITORIO).map((d) => d.clave)).toEqual([
      // DESCUBRIR: lo que hay ahi fuera. Boost va aqui y no al final porque es el escaparate de
      // OTRA gente, no una seccion de "lo mio" — y el orden de la lateral agrupa por eso.
      "inicio",
      "feed",
      "retos",
      "ranking",
      "destacados",
      // LO MIO. Puntos, Referidos y Boost SOLO en escritorio: la barra inferior de movil ya tiene
      // sus cinco. Alli la entrada a Puntos y Referidos son los botones del perfil propio, y a
      // Boost el "ver todos" de la fila de la portada.
      "perfil",
      "puntos",
      "referidos",
      // Y AL FINAL, SEPARADA: la puerta de compra. Va la última porque no es un destino de uso
      // diario, y está en ESTA lista porque el menú de móvil se deriva de ella: escrita a mano
      // allí, el VIP se habría quedado sin puerta en móvil (ver `nav-movil-cobertura`).
      "vip",
    ]);
    expect(NAV_ESCRITORIO).not.toContain("crear");
  });

  it("movil: Feed·Retos·[+]Crear·Perfil y, en el quinto hueco, el menu Mas", () => {
    // CUATRO destinos, no cinco: el quinto hueco de la barra lo ocupa el boton "Mas", que no es un
    // destino sino la puerta a los que no caben (ver `NAV_MOVIL_MAS` y `tests/nav-movil-cobertura`).
    // Ranking salio de la barra para dejarle sitio, y no se perdio: esta en el menu.
    expect(destinosDe(NAV_MOVIL).map((d) => d.clave)).toEqual(["feed", "retos", "crear", "perfil"]);
    expect(NAV_MOVIL).not.toContain("inicio");
    // el [+] (central) sigue siendo Crear, presente solo en movil
    expect(destinosDe(NAV_MOVIL).find((d) => "central" in d && d.central)?.clave).toBe("crear");
  });
});

describe("navegacion: destino activo segun la ruta", () => {
  it("cada ruta a su destino; una subruta hereda el destino", () => {
    expect(destinoActivo("/inicio")).toBe("inicio");
    expect(destinoActivo("/feed")).toBe("feed");
    expect(destinoActivo("/feed/123")).toBe("feed");
    expect(destinoActivo("/retos")).toBe("retos");
    expect(destinoActivo("/retos/123")).toBe("retos");
    expect(destinoActivo("/ranking")).toBe("ranking");
    expect(destinoActivo("/perfil")).toBe("perfil");
    expect(destinoActivo("/crear")).toBe("crear");
  });

  it('"/" (redirige por dispositivo) y una ruta desconocida no activan destino (null)', () => {
    expect(destinoActivo("/")).toBeNull();
    expect(destinoActivo("/desconocida")).toBeNull();
    // "/retosxyz" NO es subruta de /retos (no hay barra): no debe activar Retos
    expect(destinoActivo("/retosxyz")).toBeNull();
  });
});
