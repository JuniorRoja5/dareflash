/**
 * UN NOMBRE DE USUARIO RESERVADO SE DICE BAJO «NOMBRE DE USUARIO» (PQA-2, punto 7, hallazgo 22).
 *
 * El servidor rechaza un handle reservado con un VALIDATION genérico, sin decir de qué campo: el
 * formulario lo pintaba bajo «Nombre visible», que estaba bien, y el usuario no sabía qué cambiar.
 * Ahora el formulario lo mira antes de enviar con la MISMA regla (`esHandleReservado`) y lo dice bajo
 * el campo del handle, sin llamar a la API. Y la frase es la misma que la de la API, en los tres idiomas
 * (si una cambia y la otra no, el usuario lee dos cosas distintas según por dónde le llegue).
 *
 * Para romperlo: quitar el `esHandleReservado` del `guardarNombre` (rojo: el error no sale bajo el
 * handle y la API se llama).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";

const mocks = vi.hoisted(() => ({ patch: vi.fn() }));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  patchJsonCsrf: mocks.patch,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { FormularioEditarPerfil } from "@/app/(app)/(shell)/perfil/editar/formulario-editar-perfil";

afterEach(() => {
  cleanup();
  mocks.patch.mockReset();
});

function pintar(usuario: string) {
  render(
    <FormularioEditarPerfil
      nombreInicial="Ana"
      usuario={usuario}
      puntos={0}
      imagenInicial={null}
      bioInicial=""
      websiteInicial=""
      instagramInicial=""
      youtubeInicial=""
    />,
  );
  fireEvent.submit(screen.getByLabelText(es.editarPerfil.nombreUsuario).closest("form")!);
}

describe("handle reservado en editar perfil", () => {
  it.each(["admin", "Staff"])(
    "«%s»: el error sale bajo el handle, no bajo el nombre, y no se llama a la API",
    (handle) => {
      pintar(handle);
      const campo = screen.getByLabelText(es.editarPerfil.nombreUsuario);
      expect(campo.getAttribute("aria-invalid")).toBe("true");
      expect(document.getElementById("perfil-username-error")?.textContent).toBe(
        es.editarPerfil.usuarioNoDisponible,
      );
      expect(document.getElementById("perfil-nombre-error")).toBeNull();
      expect(mocks.patch).not.toHaveBeenCalled();
    },
  );

  it("un handle libre sí se envía", () => {
    mocks.patch.mockResolvedValue({ ok: true, status: 200, code: "", data: {} });
    pintar("ana_libre");
    expect(document.getElementById("perfil-username-error")).toBeNull();
    expect(mocks.patch).toHaveBeenCalledTimes(1);
  });

  it("la frase del formulario es la de la API, en es/en/de", () => {
    for (const d of [es, en, de]) {
      expect(d.editarPerfil.usuarioNoDisponible).toBe(d.api.perfilUsernameNoDisponible);
    }
  });
});
