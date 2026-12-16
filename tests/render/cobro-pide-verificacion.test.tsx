/**
 * COBRAR PIDE LA IDENTIDAD (PV3 · C2) — render real de «Pedir cobro».
 *
 * Si la API responde `COBRO_REQUIERE_VERIFICACION`, la pantalla pinta la FRASE DEL SERVIDOR y el botón
 * «Verificar mi identidad» a `/verificacion?siguiente=/wallet` (el mismo componente que el reto). Con
 * cualquier otro error, la alerta de siempre y sin botón.
 *
 * Para romperlo: pintar la alerta sin mirar el código (rojo el primero); enseñar el botón con
 * cualquier error (rojo el segundo).
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/cliente-http", async (orig) => ({
  ...(await orig<typeof import("@/lib/cliente-http")>()),
  postJsonCsrf: mocks.post,
}));

import { PedirCobro } from "@/app/(app)/(shell)/wallet/pedir-cobro";
import { es } from "@/textos/es";

afterEach(cleanup);
beforeEach(() => mocks.post.mockReset());

const METODO = {
  id: "m1",
  metodo: "BANK",
  pista: "1234",
  createdAt: new Date(0),
  comprobacion: "COMPROBADO" as const,
  pais: "ES",
  moneda: "EUR",
  tipoCuenta: "iban",
  completo: true,
};
const rechazo = (code: string, message: string) => ({
  ok: false,
  status: 403,
  code,
  data: { error: { code, message } },
});

async function pedir(container: HTMLElement) {
  const importe = container.querySelector("input")!;
  fireEvent.change(importe, { target: { value: "50" } });
  await act(async () => {
    fireEvent.submit(container.querySelector("form")!);
  });
}

describe("«Pedir cobro» y la identidad", () => {
  it("COBRO_REQUIERE_VERIFICACION → la frase del servidor y el botón que vuelve al monedero", async () => {
    mocks.post.mockResolvedValue(
      rechazo("COBRO_REQUIERE_VERIFICACION", es.api.cobroRequiereVerificacion),
    );
    const { container } = render(<PedirCobro saldoCents={100_000} metodos={[METODO]} />);
    await pedir(container);
    expect(mocks.post).toHaveBeenCalledOnce();
    expect(container.querySelector("[data-aviso-verificacion]")?.textContent).toContain(
      es.api.cobroRequiereVerificacion,
    );
    expect(
      screen.getByRole("link", { name: es.verificacion.verificarMiIdentidad }).getAttribute("href"),
    ).toBe(`/verificacion?siguiente=${encodeURIComponent("/wallet")}`);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("otro error → la alerta de siempre, sin botón de verificar", async () => {
    mocks.post.mockResolvedValue(rechazo("SALDO_INSUFICIENTE", "No tienes saldo suficiente."));
    const { container } = render(<PedirCobro saldoCents={100_000} metodos={[METODO]} />);
    await pedir(container);
    expect(screen.getByRole("alert").textContent).toBe("No tienes saldo suficiente.");
    expect(container.querySelector("[data-aviso-verificacion]")).toBeNull();
  });
});
