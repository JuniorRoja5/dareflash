/**
 * LAS ACCIONES DE MODERACIÓN EN EL PANEL, sin recargar (PQA-2).
 *
 *  - Retirar pide el MOTIVO en la confirmación: nace con el sugerido (el más repetido de las denuncias)
 *    o vacío, y sin motivo «Sí, retirar» no se puede pulsar. Lo elegido es lo que viaja.
 *  - Tras retirar, la fila dice «Retirada por moderación» y ofrece «Desbloquear» en el acto (antes se
 *    quedaba sin el veto y decía «La retiró su autor»).
 *  - Desbloquear BORRA la participación: la fila sale de la lista.
 *  - Restaurar (solo con el reto abierto) la devuelve VISIBLE en el acto, sin Desbloquear; cada una
 *    explica en su confirmación qué hace, y un rechazo del servidor se lee en la fila.
 *  - Cada acción pide al servidor lo que pinta él (`router.refresh()`): las estadísticas del reto y el
 *    contador de denuncias, que antes no se movían al descartar.
 *
 * Para romperlo: quitar `bloqueadaPorModeracion: true` de `marcarRetirada`, o el `router.refresh()` de
 * la cola o de la lista, u ofrecer Restaurar con el reto cerrado (rojo con su caso).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({
  refresh: vi.fn(),
  post: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: H.refresh, replace: vi.fn() }),
  usePathname: () => "/panel/retos/r1",
}));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("@/lib/cliente-http", async (original) => ({
  ...(await original<typeof import("@/lib/cliente-http")>()),
  postJsonCsrf: H.post,
}));

import { ColaModeracion } from "@/app/panel/moderacion/cola";
import {
  ParticipacionesPanel,
  type ParticipacionPanelUI,
} from "@/app/panel/retos/[id]/participaciones-panel";
import type { FilaCola } from "@/server/services/cola-moderacion";

afterEach(cleanup);
beforeEach(() => {
  H.refresh.mockReset();
  H.post.mockReset();
  H.post.mockResolvedValue({ ok: true, data: { ok: true } });
});

const fila = (o: Partial<ParticipacionPanelUI> = {}): ParticipacionPanelUI => ({
  submissionId: "s1",
  videoId: "v1",
  title: "Mi vídeo",
  poster: "",
  username: "autora",
  displayName: "La Autora",
  votos: 7,
  estado: "visible",
  creadaEnMs: Date.UTC(2026, 11, 1),
  reproducible: true,
  bloqueadaPorModeracion: false,
  cuentaEliminada: false,
  motivoSugerido: null,
  ...o,
});

const motivo = () => screen.getByLabelText(/Motivo/) as HTMLSelectElement;
const siRetirar = () => screen.getByRole("button", { name: "Sí, retirar" }) as HTMLButtonElement;

describe("retirar desde la lista del reto", () => {
  it("sin denuncias, el motivo nace vacío y no se puede retirar sin elegirlo", () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila()]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retirar" }));
    expect(motivo().value).toBe("");
    expect(siRetirar().disabled).toBe(true);
  });

  it("con denuncias nace con el sugerido; lo elegido viaja y la fila queda «Retirada por moderación» con Desbloquear", async () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila({ motivoSugerido: "ACOSO" })]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retirar" }));
    expect(motivo().value).toBe("ACOSO");
    fireEvent.change(motivo(), { target: { value: "OTRO" } });
    fireEvent.change(screen.getByLabelText(/Explícalo/), { target: { value: "  Plagio  " } });
    fireEvent.click(siRetirar());

    await waitFor(() => expect(screen.getByText("Retirada por moderación")).toBeDefined());
    expect(H.post).toHaveBeenCalledWith("/api/panel/participaciones/s1/retirar", {
      motivo: "OTRO",
      nota: "Plagio",
    });
    expect(screen.getByRole("button", { name: "Desbloquear" })).toBeDefined();
    expect(screen.queryByText("La retiró su autor")).toBeNull();
    expect(H.refresh).toHaveBeenCalled();
  });

  it("desbloquear borra la participación: la fila sale de la lista", async () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[
          fila({ estado: "retirada-moderacion", bloqueadaPorModeracion: true }),
          fila({ submissionId: "s2", title: "Otra" }),
        ]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Desbloquear" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, desbloquear" }));
    await waitFor(() => expect(screen.queryByText("Mi vídeo")).toBeNull());
    expect(screen.getByText("Otra")).toBeDefined();
    expect(H.refresh).toHaveBeenCalled();
  });

  it("retirada y con el reto abierto: Restaurar explica que vuelve con sus votos y la deja Visible", async () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila({ estado: "retirada-moderacion", bloqueadaPorModeracion: true })]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    expect(
      screen.getByText(/Restaurar: la de La Autora vuelve al reto con sus votos/),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Sí, restaurar" }));
    await waitFor(() => expect(screen.getByText("Visible")).toBeDefined());
    expect(H.post).toHaveBeenCalledWith("/api/panel/participaciones/s1/restaurar", {});
    expect(screen.queryByRole("button", { name: "Desbloquear" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Restaurar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Retirar" })).toBeDefined();
    expect(H.refresh).toHaveBeenCalled();
  });

  it("Desbloquear explica que se borra y deja subir otro vídeo", () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila({ estado: "retirada-moderacion", bloqueadaPorModeracion: true })]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Desbloquear" }));
    expect(
      screen.getByText(/Desbloquear: se borra con sus votos y La Autora puede subir otro vídeo/),
    ).toBeDefined();
  });

  it("con el reto cerrado no se ofrece Restaurar (Desbloquear sí)", () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila({ estado: "retirada-moderacion", bloqueadaPorModeracion: true })]}
        cursorInicial={null}
        retoAbierto={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "Restaurar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Desbloquear" })).toBeDefined();
  });

  it("si el servidor rechaza restaurar, la fila dice por qué y sigue retirada", async () => {
    H.post.mockResolvedValue({
      ok: false,
      data: {
        error: {
          code: "RETO_CERRADO",
          message: "El reto ya cerró: restaurar cambiaría el resultado.",
        },
      },
    });
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila({ estado: "retirada-moderacion", bloqueadaPorModeracion: true })]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, restaurar" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "El reto ya cerró: restaurar cambiaría el resultado.",
      ),
    );
    expect(screen.getByText("Retirada por moderación")).toBeDefined();
    expect(H.refresh).not.toHaveBeenCalled();
  });

  it("una cuenta borrada se lee «Cuenta eliminada», sin enlace", () => {
    render(
      <ParticipacionesPanel
        challengeId="r1"
        participaciones={[fila({ username: "", displayName: null, cuentaEliminada: true })]}
        cursorInicial={null}
        retoAbierto
      />,
    );
    expect(screen.getByText("Cuenta eliminada").closest("a")).toBeNull();
  });
});

const filaCola = (o: Partial<FilaCola> = {}): FilaCola => ({
  targetType: "VIDEO",
  targetId: "v9",
  denunciantes: 3,
  motivos: ["ACOSO", "SPAM"],
  motivoSugerido: "ACOSO",
  autor: { username: "autora", displayName: null, cuentaEliminada: false, image: null },
  video: { poster: "", titulo: "Vídeo denunciado", retirado: false },
  comentario: null,
  ocultoAuto: false,
  ...o,
});

describe("la cola de moderación", () => {
  it("descartar saca la fila y refresca lo que pinta el servidor (el contador)", async () => {
    render(<ColaModeracion inicial={[filaCola()]} cursorInicial={null} reto="r1" />);
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, descartar" }));
    await waitFor(() => expect(screen.queryByText("Vídeo denunciado")).toBeNull());
    expect(H.refresh).toHaveBeenCalled();
  });

  it("retirar un vídeo pide el motivo, nace con el sugerido, y lo manda", async () => {
    render(<ColaModeracion inicial={[filaCola()]} cursorInicial={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Retirar" }));
    expect(motivo().value).toBe("ACOSO");
    fireEvent.click(siRetirar());
    await waitFor(() =>
      expect(H.post).toHaveBeenCalledWith("/api/panel/moderacion/retirar", {
        targetType: "VIDEO",
        targetId: "v9",
        motivo: "ACOSO",
      }),
    );
    expect(H.refresh).toHaveBeenCalled();
  });
});
