/**
 * EL OVERRIDE DE `effect` EXISTE POR UN MOTIVO, Y CADUCA (PNX, 2026-12-10).
 *
 * `effect` ≤ 3.22.0 tiene un ReDoS en la regex que compila `Schema.TemplateLiteral`
 * (GHSA-7589-6fvf-x4pw). No es dependencia nuestra: la trae `@prisma/config` (la configuración del
 * CLI de Prisma, lo que corre en `prisma generate` y en `migrate`), que la FIJA a `3.20.0` exacto, y
 * subir Prisma dentro del major 7 no lo cambia. El arreglo está en el mismo major (3.22.1), así que se
 * fuerza desde `overrides`, igual que se hizo con `mariadb` hasta que Prisma lo subió solo.
 *
 * Dos direcciones en que esto se estropea sin avisar:
 *  - que un `npm install` o una edición a mano quite el override y volvamos a la versión vulnerable;
 *  - que Prisma suba SU fijación y el override siga aquí sin hacer nada, o forzando una versión más
 *    vieja que la que Prisma ya pide. Entonces esto se pone rojo para que se retire, con este fichero.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const leerJson = (rel: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path.join(RAIZ, rel), "utf8")) as Record<string, unknown>;

/**
 * Primera versión de `effect` con el arreglo, según el aviso GHSA-7589-6fvf-x4pw
 * (`vulnerable: <= 3.22.0`, `first_patched_version: 3.22.1`). La MISMA cifra que el override de
 * package.json (`^3.22.1`): el test de abajo exige que casen.
 */
const MINIMA_PARCHEADA = "3.22.1";

/** Compara `a.b.c` numéricamente. Negativo si x < y. Suficiente para versiones sin prerelease. */
function compararVersion(x: string, y: string): number {
  const a = x.split(".").map(Number);
  const b = y.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

describe("override de effect", () => {
  it("está declarado en package.json con la primera versión parcheada", () => {
    const overrides = (leerJson("package.json").overrides ?? {}) as Record<string, string>;
    // Una sola cifra: el override pide exactamente la primera parcheada, con el mismo `^`.
    expect(overrides.effect).toBe(`^${MINIMA_PARCHEADA}`);
    // Y convive con los que ya había.
    expect(overrides.sharp).toBeDefined();
    expect(overrides["find-my-way"]).toBeDefined();
  });

  it("lo instalado es la versión parcheada", () => {
    const instalada = String(leerJson("node_modules/effect/package.json").version);
    expect(compararVersion(instalada, MINIMA_PARCHEADA)).toBeGreaterThanOrEqual(0);
  });

  it("sigue haciendo falta: @prisma/config aún fija una versión sin parchear", () => {
    // Cuando esto falle, Prisma ya pide una versión parcheada por sí mismo: RETIRA el override de
    // package.json y este fichero entero.
    const config = leerJson("node_modules/@prisma/config/package.json");
    const pedida = String((config.dependencies as Record<string, string>).effect).replace(
      /^[\^~=]/,
      "",
    );
    expect(compararVersion(pedida, MINIMA_PARCHEADA)).toBeLessThan(0);
  });
});
