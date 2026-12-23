/**
 * PNV · QUIÉN ENTRA AL PANEL SE DECIDE EN UN SITIO (`ROL_MINIMO_PANEL`, `lib/permisos`).
 *
 * El guard del panel (`protegerPanel`) lo exige y el menú de cuenta de la web lo lee para ofrecer la
 * entrada «Panel de administración». Si el menú escribiera su propia lista de roles, el día que cambie
 * quién entra al panel el enlace se ofrecería a quien rebota, o se le escondería a quien entra, y
 * ningún test de producto lo vería (el enlace no protege nada; el guard sí).
 *
 * Se lee el CÓDIGO sin comentarios: un rol nombrado en un comentario no decide nada.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { puedeEntrarAlPanel, ROL_MINIMO_PANEL } from "@/lib/permisos";

const RAIZ = join(process.cwd(), "src");
const sinComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const codigo = (rel: string) => sinComentarios(readFileSync(join(RAIZ, rel), "utf8"));

const MENU = [
  "app/(app)/(shell)/cuenta-logica.ts",
  "app/(app)/(shell)/menu-cuenta.tsx",
  "app/(app)/(shell)/barra-superior.tsx",
  "app/(app)/(shell)/perfil/perfil-vista.tsx",
];

describe("PNV · el rol del panel, en un solo sitio", () => {
  it("el guard del panel exige ROL_MINIMO_PANEL, no un literal", () => {
    const guard = codigo("app/panel/panel-guard.ts");
    const proteger = /export async function protegerPanel[\s\S]*?\n\}/.exec(guard)?.[0] ?? "";
    expect(proteger).toMatch(/requireRole\(\s*ROL_MINIMO_PANEL\s*\)/);
    expect(proteger).not.toMatch(/requireRole\(\s*["'`]/);
  });

  it.each(MENU)("%s no escribe ningún rol: pregunta a `puedeEntrarAlPanel`", (rel) => {
    expect(codigo(rel)).not.toMatch(/["'`](?:ADMIN|MODERATOR)["'`]/);
  });

  it("el perfil (el menú del móvil) saca la entrada de `itemsMenuCuenta`, no de su propia regla", () => {
    expect(codigo("app/(app)/(shell)/perfil/perfil-vista.tsx")).toMatch(
      /itemsMenuCuenta\(\s*true,\s*esCuentaEmpresa,\s*rol\s*\)/,
    );
  });

  it("y la lógica del menú decide la entrada con `puedeEntrarAlPanel`", () => {
    expect(codigo("app/(app)/(shell)/cuenta-logica.ts")).toMatch(/puedeEntrarAlPanel\(\s*rol\s*\)/);
  });

  it("el umbral: MODERATOR y por encima entran; USER, desconocidos y nadie, no", () => {
    expect(ROL_MINIMO_PANEL).toBe("MODERATOR");
    expect(["ADMIN", "MODERATOR"].map(puedeEntrarAlPanel)).toEqual([true, true]);
    expect(["USER", "SUPERADMIN", "", null, undefined].map(puedeEntrarAlPanel)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
