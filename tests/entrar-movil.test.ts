/**
 * EL «ENTRAR» DE LA BARRA DE MÓVIL (PQA, punto 4) — `hrefEntrarDesde`, pura.
 *
 * Vuelve a la página en la que estaba quien entra, con la MISMA regla que `/entrar` aplica al leer
 * `siguiente`: una ruta que allí no pasaría aquí no se escribe. Para romperlo: quitar
 * `esRutaLocalSegura` (rojo con «//otro.example»).
 */
import { describe, expect, it } from "vitest";

import { hrefEntrarDesde } from "@/components/ui/logic";
import { rutaSiguienteSegura } from "@/lib/ruta-siguiente";

describe("hrefEntrarDesde", () => {
  it("vuelve a la página, codificada", () => {
    expect(hrefEntrarDesde("/retos/abc-reto")).toBe("/entrar?siguiente=%2Fretos%2Fabc-reto");
    expect(hrefEntrarDesde("/u/ana")).toBe("/entrar?siguiente=%2Fu%2Fana");
  });

  it("sin ruta, en la raíz o con una ruta que no es local: /entrar a secas", () => {
    for (const r of [null, undefined, "", "/", "//otro.example", "/\\otro", "https://x.y/z", "x"]) {
      expect(hrefEntrarDesde(r)).toBe("/entrar");
    }
  });

  it("lo que escribe, /entrar lo acepta tal cual al leerlo", () => {
    for (const r of ["/retos/abc-reto", "/feed", "/u/ana"]) {
      const siguiente = new URL(hrefEntrarDesde(r), "http://x").searchParams.get("siguiente");
      expect(rutaSiguienteSegura(siguiente, "MAL")).toBe(r);
    }
  });
});
