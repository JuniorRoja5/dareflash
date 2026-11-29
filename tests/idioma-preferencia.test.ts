/**
 * LA PREFERENCIA DE IDIOMA, PARTE PURA (Fase 11 · P5c1) — `lib/idioma-preferencia`.
 *
 *  - UNA regla de entrada y lectura (`idiomaParaGuardar`): el catálogo `es`/`en`/`de`, nada más; y para
 *    USARLA (`idiomaPreferido`), además servida ahora.
 *  - En producción se sirve SOLO lo publicado (hoy, «es»): no hay nada que elegir.
 *  - Elegir idioma es la MISMA página en el otro idioma, con su query y su ancla (`rutaEnIdioma`).
 *  - El aviso solo sale si hay preferencia usable y la página está en otro idioma.
 *
 * Para romperlo: aceptar `fr` o `EN` (rojo regla); servir `en` fuera de desarrollo (rojo producción);
 * perder la query o ir a la portada al cambiar (rojo misma página); avisar sin preferencia (rojo aviso).
 */
import { describe, expect, it } from "vitest";

import { IDIOMAS_PUBLICADOS } from "../src/config/constants";
import {
  codigoDeIdioma,
  COOKIE_IDIOMA_PREF,
  cookieDeIdiomaPref,
  hayQueAvisar,
  idiomaParaGuardar,
  idiomaPreferido,
  idiomasServidos,
  NOMBRE_PROPIO_IDIOMA,
  rutaEnIdioma,
} from "../src/lib/idioma-preferencia";

describe("una regla para lo que entra y lo que se lee", () => {
  it.each(["es", "en", "de"])("«%s» vale", (v) => {
    expect(idiomaParaGuardar(v)).toBe(v);
  });

  it.each(["fr", "EN", "es-ES", "xx", "", " es", "es ", null, undefined, 1, {}, ["es"]])(
    "%j no vale: null, sin corregir nada",
    (v) => {
      expect(idiomaParaGuardar(v)).toBeNull();
    },
  );

  it("para USARLA tiene que servirse: `en` con solo «es» servido no es preferencia", () => {
    expect(idiomaPreferido("en", ["es"])).toBeNull();
    expect(idiomaPreferido("en", ["es", "en", "de"])).toBe("en");
    expect(idiomaPreferido("fr", ["es", "en", "de"])).toBeNull();
  });
});

describe("qué se sirve", () => {
  it("en producción, SOLO lo publicado (desde la P5c2, los tres)", () => {
    expect(IDIOMAS_PUBLICADOS).toEqual(["es", "en", "de"]);
    expect(idiomasServidos(IDIOMAS_PUBLICADOS, false)).toEqual(["es", "en", "de"]);
    // Con uno solo publicado, solo ese: no habría nada que elegir.
    expect(idiomasServidos(["es"], false)).toEqual(["es"]);
  });

  it("en desarrollo, el catálogo entero (para construir el selector antes de publicar)", () => {
    expect(idiomasServidos(IDIOMAS_PUBLICADOS, true)).toEqual(["es", "en", "de"]);
  });

  it("los idiomas se nombran en su propio idioma, y el código va en mayúsculas", () => {
    expect(NOMBRE_PROPIO_IDIOMA).toEqual({ es: "Español", en: "English", de: "Deutsch" });
    expect(codigoDeIdioma("de")).toBe("DE");
  });
});

describe("elegir idioma = la MISMA página en ese idioma, con sus parámetros", () => {
  const CASOS: Array<[{ pathname: string; search?: string; hash?: string }, string, string]> = [
    [
      { pathname: "/retos", search: "?pagina=3&orden=premio" },
      "en",
      "/en/retos?pagina=3&orden=premio",
    ],
    [{ pathname: "/en/retos", search: "?pagina=3" }, "es", "/retos?pagina=3"],
    [
      { pathname: "/en/retos/ab12-salto", search: "?v=1", hash: "#comentarios" },
      "de",
      "/de/retos/ab12-salto?v=1#comentarios",
    ],
    [
      { pathname: "/feed", search: "?video=v9&comentario=c1" },
      "en",
      "/en/feed?video=v9&comentario=c1",
    ],
    [{ pathname: "/de/u/ana" }, "en", "/en/u/ana"],
    [{ pathname: "/" }, "en", "/en"],
    [{ pathname: "/en" }, "es", "/"],
    [{ pathname: "/destacados" }, "de", "/de/destacados"],
    [{ pathname: "/entrar", search: "?siguiente=%2Fcrear" }, "en", "/en/entrar?siguiente=%2Fcrear"],
    [{ pathname: "/xx/perfil" }, "en", "/en/perfil"],
  ];
  it.each(CASOS)("%j → %s = %s", (donde, destino, esperado) => {
    expect(rutaEnIdioma(donde, destino as "es")).toBe(esperado);
  });
});

describe("el aviso", () => {
  it("solo con preferencia usable y la página en OTRO idioma", () => {
    expect(hayQueAvisar("es", null)).toBe(false);
    expect(hayQueAvisar("es", "es")).toBe(false);
    expect(hayQueAvisar("es", "en")).toBe(true);
    expect(hayQueAvisar("en", "es")).toBe(true);
    // El pseudo-idioma (solo desarrollo) no lo prefiere nadie.
    expect(hayQueAvisar("xx", "en")).toBe(false);
  });
});

describe("la cookie", () => {
  it("lleva el idioma, vale un año, para todo el sitio y sin `httpOnly` (la escribe el navegador)", () => {
    expect(COOKIE_IDIOMA_PREF).toBe("df-idioma-pref");
    expect(cookieDeIdiomaPref("en")).toBe(
      "df-idioma-pref=en; path=/; max-age=31536000; samesite=lax",
    );
  });
});
