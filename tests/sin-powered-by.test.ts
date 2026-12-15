/**
 * SIN `X-Powered-By` (PQA, punto 5).
 *
 * Next añade `X-Powered-By: Next.js` a toda respuesta salvo que `poweredByHeader` sea `false`; el
 * informe de QA lo vio en producción. Sin la clave, el valor por defecto de Next la vuelve a poner, así
 * que se fija que la clave esté y valga exactamente `false` (no basta con que sea «falsa»: `undefined`
 * es el defecto de Next, que es `true`).
 *
 * La respuesta real no se puede pedir desde aquí (arrancar Next exige un build y sus variables); se
 * midió con un build de producción y `curl -I` al entregar. Para romperlo: borrar la línea de
 * `next.config.ts` (rojo).
 */
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

describe("cabeceras de la respuesta", () => {
  it("next.config apaga X-Powered-By", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("y ninguna regla de cabeceras la vuelve a escribir a mano", async () => {
    const reglas = (await nextConfig.headers?.()) ?? [];
    const claves = reglas.flatMap((r) => r.headers.map((h) => h.key.toLowerCase()));
    expect(claves).not.toContain("x-powered-by");
  });
});
