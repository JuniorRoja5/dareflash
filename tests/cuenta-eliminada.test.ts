/**
 * «CUENTA ELIMINADA», UNA REGLA PARA TODO LO QUE LEE EL EQUIPO (PCI, revisión).
 *
 * Una cuenta borrada sigue siendo una fila con un sello `del_…` en el `username`. Fija que la regla
 * (`lib/cuenta-eliminada`) nombra por su @ solo a una cuenta viva, y que en los servicios ya no queda
 * ninguna versión escrita a mano («(cuenta borrada)» con el sello de respaldo detrás): la de los CSV de
 * patrocinios y la de la revisión de titulares iban por libre.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  aliasOEliminada,
  aliasParaPanel,
  CUENTA_ELIMINADA,
  esCuentaViva,
} from "../src/lib/cuenta-eliminada";

const viva = { username: "marta", deletedAt: null };
const borrada = { username: "del_0123456789abcdef", deletedAt: new Date() };

describe("la regla", () => {
  it("una viva por su @; una borrada o una que no está, nunca por su sello", () => {
    expect(aliasParaPanel(viva)).toBe("marta");
    expect(aliasParaPanel(borrada)).toBeNull();
    expect(aliasParaPanel(undefined)).toBeNull();
    expect(aliasOEliminada(viva)).toBe("marta");
    expect(aliasOEliminada(borrada)).toBe(CUENTA_ELIMINADA);
    expect(aliasOEliminada(null)).toBe("Cuenta eliminada");
    expect(esCuentaViva(borrada)).toBe(false);
  });
});

describe("nadie la escribe a mano en los servicios", () => {
  it("ni «(cuenta borrada)» ni el username como respaldo de una cuenta que no está", () => {
    const dir = join(__dirname, "..", "src", "server", "services");
    const malos = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .filter((f) => /["'`]\(cuenta borrada\)["'`]/.test(readFileSync(join(dir, f), "utf8")));
    expect(malos).toEqual([]);
  });
});
