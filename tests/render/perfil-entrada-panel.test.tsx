/**
 * PNV · LA PUERTA AL PANEL TAMBIÉN EN MÓVIL. En móvil no hay menú del avatar: la lista de opciones de
 * cuenta de `/perfil` hace de menú. La entrada «Panel de administración» sale de la MISMA función que
 * la de escritorio (`itemsMenuCuenta`), así que la regla no se puede escribir dos veces.
 *
 * Para romperlo: ofrecerla sin preguntar el rol (un USER la vería: rojo), o pintarla en el perfil de
 * otra persona (rojo).
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolverServidor } from "../helpers/render-servidor";

// Componente de SERVIDOR que en jsdom suspende y deja el contenedor vacío (ver `perfil-racha`).
vi.mock("@/components/ui/conmutador-tema-servidor", () => ({
  ConmutadorTemaServidor: () => <button type="button">Tema</button>,
}));

import { PerfilVista } from "@/app/(app)/(shell)/perfil/perfil-vista";

afterEach(cleanup);

const base = {
  displayName: "Ana",
  handle: "ana",
  imagen: null,
  bio: null,
  website: null,
  instagram: null,
  youtube: null,
  puntos: 600,
  retosGanados: 2,
  totalVideos: 0,
  videos: [],
  idioma: "es" as const,
  videosUrl: "/api/perfil/videos",
};

async function pintar(props: Parameters<typeof PerfilVista>[0]) {
  const c = render(await resolverServidor(<PerfilVista {...props} />)).container;
  // Si no renderiza, las aserciones de ausencia mentirían.
  expect(c.textContent).toContain(props.handle);
  return screen.queryByRole("link", { name: "Panel de administración" });
}

describe("PNV · «Panel de administración» en /perfil (el menú del móvil)", () => {
  it.each(["ADMIN", "MODERATOR"])("con %s sale en MI perfil, y lleva a /panel", async (rol) => {
    const enlace = await pintar({ ...base, esPropio: true, rol });
    expect(enlace?.getAttribute("href")).toBe("/panel");
  });

  it("con USER no sale", async () => {
    expect(await pintar({ ...base, esPropio: true, rol: "USER" })).toBeNull();
  });

  it("una cuenta de EMPRESA no la ve, tenga el rol que tenga", async () => {
    expect(
      await pintar({ ...base, esPropio: true, rol: "ADMIN", esCuentaEmpresa: true }),
    ).toBeNull();
  });

  it("en el perfil de OTRA persona no sale, aunque quien mire sea admin", async () => {
    expect(await pintar({ ...base, esPropio: false, rol: "ADMIN" })).toBeNull();
  });
});
