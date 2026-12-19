/**
 * POST /api/panel/participaciones/[id]/retirar — se protege a sí mismo con requireRole("ADMIN") + CSRF.
 * Con dientes: un USER recibe 403 y el servicio NO se llama (no puede retirar la participación de otro);
 * el ADMIN retira; sin CSRF -> 403; id inexistente -> 404. Y (PQA-2) sin motivo no se retira: lo elige
 * quien modera y es el que se le dice a la persona.
 */
import { falso } from "./helpers/valores-falsos";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { issueCsrfToken } from "../src/server/auth/csrf";

const SECRET = falso("retirar-secret-suficientemente-largo-de-verdad");
const APP_URL = "http://test.local";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  retirarParticipacionPorModeracion: vi.fn(),
}));

vi.mock("@/config/env", () => ({ env: { APP_URL, AUTH_SECRET: SECRET } }));
vi.mock("@/server/auth/current-user", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/server/db/client", () => ({ prisma: {} }));
// UN SOLO CAMINO (revisión PQA-2): la ruta retira por la misma vía que la cola de moderación.
vi.mock("@/server/services/moderar", async (orig) => {
  const real = await orig<typeof import("@/server/services/moderar")>();
  return { ...real, retirarParticipacionPorModeracion: mocks.retirarParticipacionPorModeracion };
});

import { POST as RETIRAR } from "../src/app/api/panel/participaciones/[id]/retirar/route";

const ADMIN = { userId: "admin-1", sessionId: "sess-a", role: "ADMIN", emailVerified: new Date() };
const USER = { userId: "user-1", sessionId: "sess-u", role: "USER", emailVerified: new Date() };

function req(
  id: string,
  session: { sessionId: string },
  opts: { csrf?: string | null; cuerpo?: unknown } = {},
): Request {
  const headers: Record<string, string> = { Origin: APP_URL, "Content-Type": "application/json" };
  if (opts.csrf !== null)
    headers["X-CSRF-Token"] = opts.csrf ?? issueCsrfToken(SECRET, session.sessionId);
  return new Request(`http://test.local/api/panel/participaciones/${id}/retirar`, {
    method: "POST",
    headers,
    body: JSON.stringify("cuerpo" in opts ? opts.cuerpo : { motivo: "SPAM" }),
  });
}

const retirar = (
  session: typeof ADMIN,
  id = "sub-1",
  opts: { csrf?: string | null; cuerpo?: unknown } = {},
) => RETIRAR(req(id, session, opts), { params: Promise.resolve({ id }) });

beforeEach(() => {
  mocks.getCurrentUser.mockReset();
  mocks.retirarParticipacionPorModeracion.mockReset();
  mocks.retirarParticipacionPorModeracion.mockResolvedValue({
    estado: "hecho",
    denunciasCerradas: 0,
  });
});

describe("POST /api/panel/participaciones/[id]/retirar", () => {
  it("ADMIN -> 200 y retira la submission de la URL", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    const res = await retirar(ADMIN, "sub-42");
    expect(res.status).toBe(200);
    expect(mocks.retirarParticipacionPorModeracion).toHaveBeenCalledWith(
      expect.anything(),
      "sub-42",
      {
        motivo: "SPAM",
        nota: null,
      },
    );
  });

  it("sin motivo, o con uno fuera del catálogo -> 400 y NO retira", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    for (const cuerpo of [{}, { motivo: "INVENTADO" }, null]) {
      expect((await retirar(ADMIN, "sub-1", { cuerpo })).status, JSON.stringify(cuerpo)).toBe(400);
    }
    expect(mocks.retirarParticipacionPorModeracion).not.toHaveBeenCalled();
  });

  it("«Otro» con su texto: llega recortado y es el que se le dirá a la persona", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    await retirar(ADMIN, "sub-7", { cuerpo: { motivo: "OTRO", nota: "  No cumple las reglas  " } });
    expect(mocks.retirarParticipacionPorModeracion).toHaveBeenCalledWith(
      expect.anything(),
      "sub-7",
      {
        motivo: "OTRO",
        nota: "No cumple las reglas",
      },
    );
  });

  it("USER -> 403 y NO retira (un usuario no puede retirar la de otro)", async () => {
    mocks.getCurrentUser.mockResolvedValue(USER);
    const res = await retirar(USER);
    expect(res.status).toBe(403);
    expect(mocks.retirarParticipacionPorModeracion).not.toHaveBeenCalled();
  });

  it("sin token CSRF -> 403 y NO retira", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    const res = await retirar(ADMIN, "sub-1", { csrf: null });
    expect(res.status).toBe(403);
    expect(mocks.retirarParticipacionPorModeracion).not.toHaveBeenCalled();
  });

  it("participación inexistente -> 404", async () => {
    mocks.getCurrentUser.mockResolvedValue(ADMIN);
    mocks.retirarParticipacionPorModeracion.mockResolvedValueOnce({
      estado: "rechazado",
      motivo: "NO_ENCONTRADO",
    });
    const res = await retirar(ADMIN, "fantasma");
    expect(res.status).toBe(404);
  });
});
