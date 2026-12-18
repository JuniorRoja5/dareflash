/**
 * BORRAR LA CUENTA DICE QUÉ FALLA, BAJO SU CAMPO (PQA-2, punto 7, hallazgo 53).
 *
 * Antes, todo error salía en una línea bajo el botón: con la contraseña vacía, «Datos inválidos.» (la
 * API no dice qué campo), y con la contraseña y la palabra mal, solo «La contraseña no es correcta.»
 * (el servidor mira primero la contraseña). Ahora:
 *  - contraseña vacía y palabra mal se dicen LAS DOS, cada una bajo su campo, sin llamar a la API (la
 *    regla de la palabra es la del servidor, `esPalabraDeBorrar` en `lib`);
 *  - la contraseña incorrecta (INVALID_CREDENTIALS) sale bajo «Tu contraseña» con la frase de la API;
 *  - lo demás (saldo cambiado, ocupado…) sigue en la línea general;
 *  - la frase de la palabra es la misma que la de la API, en los tres idiomas.
 *
 * Para romperlo: quitar la comprobación previa (rojo: llama a la API con la palabra mal) o volver a
 * mandar INVALID_CREDENTIALS a `setError` (rojo: el error no está bajo la contraseña).
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";

const mocks = vi.hoisted(() => ({ post: vi.fn(), postCsrf: vi.fn() }));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  postJson: mocks.post,
  postJsonCsrf: mocks.postCsrf,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/perfil/editar",
}));

import { FormularioBaja } from "@/components/baja/formulario-baja";

const t = es.borrarCuenta;

afterEach(() => {
  cleanup();
  mocks.post.mockReset();
  mocks.postCsrf.mockReset();
});

function pintar() {
  const { container } = render(
    <FormularioBaja modo={{ tipo: "clave" }} renuncia={null} textoRenuncia={null} />,
  );
  const escribir = (id: string, v: string) =>
    fireEvent.change(container.querySelector(`#${id}`)!, { target: { value: v } });
  const enviar = async () => {
    await act(async () => {
      fireEvent.submit(container.querySelector("form")!);
    });
  };
  const errorDe = (id: string) => document.getElementById(`${id}-error`)?.textContent ?? null;
  const general = () => container.querySelector('[role="alert"]')?.textContent ?? null;
  return { escribir, enviar, errorDe, general };
}

describe("borrar la cuenta: qué falla", () => {
  it("vacío: las dos cosas, cada una bajo su campo, y no se llama a la API", async () => {
    const f = pintar();
    await f.enviar();
    expect(f.errorDe("baja-clave")).toBe(t.faltaClave);
    expect(f.errorDe("baja-palabra")).toBe(t.palabraNoValida);
    expect(f.general()).toBeNull();
    expect(mocks.postCsrf).not.toHaveBeenCalled();
  });

  it("con contraseña pero la palabra mal: solo la palabra, sin llamar", async () => {
    const f = pintar();
    f.escribir("baja-clave", "algo");
    f.escribir("baja-palabra", "BORRA");
    await f.enviar();
    expect(f.errorDe("baja-clave")).toBeNull();
    expect(f.errorDe("baja-palabra")).toBe(t.palabraNoValida);
    expect(mocks.postCsrf).not.toHaveBeenCalled();
  });

  it("la palabra de otro idioma también vale (la regla del servidor)", async () => {
    mocks.postCsrf.mockResolvedValue({
      ok: false,
      status: 403,
      code: "INVALID_CREDENTIALS",
      data: { error: { code: "INVALID_CREDENTIALS", message: es.api.bajaClaveIncorrecta } },
    });
    const f = pintar();
    f.escribir("baja-clave", "mal");
    f.escribir("baja-palabra", " delete ");
    await f.enviar();
    expect(mocks.postCsrf).toHaveBeenCalledTimes(1);
    // Y la contraseña incorrecta sale bajo SU campo, con la frase de la API.
    expect(f.errorDe("baja-clave")).toBe(es.api.bajaClaveIncorrecta);
    expect(f.errorDe("baja-palabra")).toBeNull();
    expect(f.general()).toBeNull();
  });

  it("lo que no es de un campo sigue en la línea general", async () => {
    mocks.postCsrf.mockResolvedValue({
      ok: false,
      status: 409,
      code: "RETIRADA_EN_CURSO",
      data: {
        error: { code: "RETIRADA_EN_CURSO", message: es.api.bajaRechazo_RETIRADA_EN_CURSO },
      },
    });
    const f = pintar();
    f.escribir("baja-clave", "buena");
    f.escribir("baja-palabra", "BORRAR");
    await f.enviar();
    expect(f.general()).toContain(es.api.bajaRechazo_RETIRADA_EN_CURSO.slice(0, 20));
    expect(f.errorDe("baja-clave")).toBeNull();
  });

  it("la frase de la palabra es la de la API, en es/en/de", () => {
    for (const d of [es, en, de]) {
      expect(d.borrarCuenta.palabraNoValida).toBe(d.api.bajaRechazo_PALABRA_NO_VALIDA);
    }
  });
});
