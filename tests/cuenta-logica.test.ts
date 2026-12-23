/**
 * Lógica PURA del menú de cuenta (P5). Con dientes: "Cerrar sesión" SOLO con sesión; un invitado solo
 * ve "Entrar". Invertir el criterio (ofrecer logout a un invitado) cae en rojo.
 */
import { describe, expect, it } from "vitest";

import { itemsMenuCuenta } from "../src/app/(app)/(shell)/cuenta-logica";

describe("itemsMenuCuenta", () => {
  it("con sesión -> ver perfil + editar perfil y cuenta + cerrar sesión (en ese orden)", () => {
    const items = itemsMenuCuenta(true);
    expect(items.map((i) => i.id)).toEqual(["perfil", "editar", "logout"]);
    // PQA-2: «Editar perfil y cuenta» lleva a donde se cambian el nombre, el correo y la contraseña.
    expect(items.find((i) => i.id === "editar")?.href).toBe("/perfil/editar");
    // "Ver mi perfil" navega a /perfil; "Cerrar sesión" es una ACCIÓN (sin href).
    expect(items.find((i) => i.id === "perfil")?.href).toBe("/perfil");
    expect(items.find((i) => i.id === "logout")?.href).toBeUndefined();
  });

  it("PNV · ADMIN y MODERATOR -> «Panel de administración» a /panel, justo antes de cerrar sesión", () => {
    for (const rol of ["ADMIN", "MODERATOR"]) {
      const items = itemsMenuCuenta(true, false, rol);
      expect(items.map((i) => i.id)).toEqual(["perfil", "editar", "panel", "logout"]);
      expect(items.find((i) => i.id === "panel")?.href).toBe("/panel");
    }
  });

  it("PNV · un USER, un rol desconocido o sin rol: sin entrada al panel", () => {
    for (const rol of ["USER", "SUPERADMIN", null]) {
      expect(itemsMenuCuenta(true, false, rol).some((i) => i.id === "panel")).toBe(false);
    }
  });

  it("PNV · una cuenta de EMPRESA no la ve (su menú es el del portal), ni un invitado", () => {
    for (const rol of ["USER", "ADMIN", "MODERATOR"]) {
      expect(itemsMenuCuenta(true, true, rol).some((i) => i.id === "panel")).toBe(false);
      expect(itemsMenuCuenta(false, false, rol).some((i) => i.id === "panel")).toBe(false);
    }
  });

  it("invitado -> SOLO entrar (nunca 'cerrar sesión')", () => {
    const items = itemsMenuCuenta(false);
    expect(items.map((i) => i.id)).toEqual(["entrar"]);
    expect(items.some((i) => i.id === "logout")).toBe(false);
    expect(items[0]?.href).toBe("/entrar");
  });
});
