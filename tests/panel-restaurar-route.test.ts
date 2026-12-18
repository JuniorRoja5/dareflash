/**
 * POST /api/panel/participaciones/[id]/restaurar (PQA-2) — se protege a sí misma con
 * requireRole("ADMIN") + CSRF. Con dientes: un USER recibe 403 y el servicio NO se llama; cada rechazo
 * del servicio sale con SU frase (la de un reto cerrado, la pedida tal cual); y si Bunny no responde,
 * 503 «inténtalo de nuevo» en vez de un rechazo que no se sabe si es cierto. La regla en sí (reto
 * abierto, autor vivo, doble clic) la fija `restaurar-participacion`, contra la BD.
 */
import { falso } from "./helpers/valores-falsos";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { issueCsrfToken } from "../src/server/auth/csrf";

const SECRET = falso("restaurar-secret-suficientemente-largo-de-verdad");
const APP_URL = "http://test.local";
const API_BUNNY = falso("api-bunny-restaurar");

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  restaurarParticipacion: vi.fn(),
}));

vi.mock("@/config/env", () => ({
  env: {
    APP_URL,
    AUTH_SECRET: SECRET,
    BUNNY_STREAM_LIBRARY_ID: "biblioteca",
    BUNNY_STREAM_API_KEY: API_BUNNY,
  },
}));
vi.mock("@/server/auth/current-user", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/server/services/participacion-restaurar", async (orig) => {
  const real = await orig<typeof import("@/server/services/participacion-restaurar")>();
  return { ...real, restaurarParticipacion: mocks.restaurarParticipacion };
});

import { POST as RESTAURAR } from "../src/app/api/panel/participaciones/[id]/restaurar/route";

const ADMIN = { userId: "admin-1", sessionId: "sess-a", role: "ADMIN", emailVerified: new Date() };
const USER = { userId: "user-1", sessionId: "sess-u", role: "USER", emailVerified: new Date() };

function req(
  id: string,
  session: { sessionId: string },
  csrf: string | null = undefined!,
): Request {
  const headers: Record<string, string> = { Origin: APP_URL, "Content-Type": "application/json" };
  if (csrf !== null) headers["X-CSRF-Token"] = csrf ?? issueCsrfToken(SECRET, session.sessionId);
  return new Request(`http://test.local/api/panel/participaciones/${id}/restaurar`, {
    method: "POST",
    headers,
    body: "{}",
  });
}

const restaurar = (session: typeof ADMIN, id = "sub-1", csrf?: string | null) =>
  RESTAURAR(req(id, session, csrf ?? undefined!), { params: Promise.resolve({ id }) });

beforeEach(() => {
  mocks.getCurrentUser.mockReset();
  mocks.restaurarParticipacion.mockReset();
  mocks.restaurarParticipacion.mockResolvedValue({ estado: "restaurada" });
});

describe("POST /api/panel/participaciones/[id]/restaurar", () => {
  it("ADMIN -> 200; restaura la de la URL a nombre de quien modera", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    const res = await restaurar(ADMIN, "sub-42");
    expect(res.status).toBe(200);
    expect(mocks.restaurarParticipacion).toHaveBeenCalledWith(
      expect.anything(),
      "sub-42",
      "admin-1",
      expect.any(Function),
    );
  });

  it("el doble clic (sin cambios) también es 200", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    mocks.restaurarParticipacion.mockResolvedValue({ estado: "sin_cambios" });
    expect((await restaurar(ADMIN)).status).toBe(200);
  });

  it("USER -> 403 y el servicio NO se llama", async () => {
    mocks.getCurrentUser.mockResolvedValue(USER);
    expect((await restaurar(USER)).status).toBe(403);
    expect(mocks.restaurarParticipacion).not.toHaveBeenCalled();
  });

  it("sin CSRF -> 403", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    const res = await RESTAURAR(req("sub-1", ADMIN, null), {
      params: Promise.resolve({ id: "sub-1" }),
    });
    expect(res.status).toBe(403);
    expect(mocks.restaurarParticipacion).not.toHaveBeenCalled();
  });

  it.each([
    ["RETO_CERRADO", 409, "El reto ya cerró: restaurar cambiaría el resultado."],
    ["NO_EXISTE", 404, "Esa participación ya no existe: si se desbloqueó, se borró con sus votos."],
    ["NO_MODERACION", 409, "Solo se puede restaurar una participación que retiró moderación."],
    [
      "AUTOR_NO_DISPONIBLE",
      409,
      "La cuenta de su autor está borrada o suspendida: no se puede restaurar.",
    ],
    [
      "VIDEO_NO_DISPONIBLE",
      409,
      "El vídeo ya no está disponible en Bunny: no se puede restaurar. Con «Desbloquear» puede subir otro.",
    ],
  ])("rechazo %s -> %i con su frase", async (motivo, http, mensaje) => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    mocks.restaurarParticipacion.mockResolvedValue({ estado: "rechazado", motivo });
    const res = await restaurar(ADMIN);
    expect(res.status).toBe(http);
    expect(await res.json()).toEqual({ error: { code: motivo, message: mensaje } });
  });

  it("Bunny no responde -> 503 «inténtalo de nuevo», no un rechazo", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    mocks.restaurarParticipacion.mockRejectedValue(new Error("red caída"));
    const res = await restaurar(ADMIN);
    expect(res.status).toBe(503);
    const cuerpo = (await res.json()) as { error: { message: string } };
    expect(cuerpo.error.message).toMatch(/Inténtalo de nuevo/);
  });
});
