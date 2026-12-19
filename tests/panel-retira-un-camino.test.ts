/**
 * UN SOLO CAMINO PARA RETIRAR DESDE EL PANEL (revisión de la PQA-2).
 *
 * El fallo: la ficha del reto retiraba con `retirarParticipacion` a secas, que no levanta el
 * auto-oculto ni cierra las denuncias (la cola sí, por `retirarPorModeracion`). Un vídeo escondido por
 * denuncias, retirado desde la ficha y restaurado, volvía a PUBLISHED con el aviso «vuelve a estar en
 * el reto» y seguía fuera del feed, con sus denuncias abiertas.
 *
 * Lo que se fija: ninguna ruta bajo `src/app/api/panel` nombra `retirarParticipacion` ni
 * `retirarParticipacionEnTx` (fuera de comentarios). Desde el panel se retira por
 * `retirarPorModeracion` o `retirarParticipacionPorModeracion`, que es lo mismo. Una ruta nueva que
 * vuelva al atajo → rojo, con fichero y línea.
 *
 * Para romperlo: volver a importar `retirarParticipacion` en la ruta de participaciones/[id]/retirar.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const PANEL = path.join(RAIZ, "src", "app", "api", "panel");

function ficheros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return ficheros(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

/** Quita los comentarios CONSERVANDO los saltos de línea: así el número de línea del fallo es el real. */
function sinComentarios(texto: string): string {
  return texto
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ATAJO = /\bretirarParticipacion(EnTx)?\b/;

describe("desde el panel se retira por un solo camino", () => {
  const rutas = ficheros(PANEL);

  it("el censo encuentra las rutas del panel (si no, el test no mide nada)", () => {
    expect(rutas.length).toBeGreaterThan(10);
    expect(rutas.some((r) => r.includes(path.join("participaciones", "[id]", "retirar")))).toBe(
      true,
    );
  });

  it("ninguna ruta bajo src/app/api/panel nombra retirarParticipacion ni su EnTx", () => {
    const fallos: string[] = [];
    for (const f of rutas) {
      sinComentarios(readFileSync(f, "utf8"))
        .split("\n")
        .forEach((linea, i) => {
          if (ATAJO.test(linea)) {
            fallos.push(
              `${path.relative(RAIZ, f).replaceAll("\\", "/")}:${i + 1}: ${linea.trim()}`,
            );
          }
        });
    }
    expect(fallos, "retira por retirarPorModeracion / retirarParticipacionPorModeracion").toEqual(
      [],
    );
  });

  it("la ruta de la ficha del reto retira por el camino de la cola", () => {
    const ruta = readFileSync(
      path.join(PANEL, "participaciones", "[id]", "retirar", "route.ts"),
      "utf8",
    );
    expect(sinComentarios(ruta)).toMatch(/\bretirarParticipacionPorModeracion\(/);
  });
});
