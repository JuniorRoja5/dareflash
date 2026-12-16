/**
 * EL CLIENTE DE DIDIT (PV2): qué sale de una decisión y cómo se dicen los errores.
 *
 *  1. `leerCuerpoDecision` devuelve EXACTAMENTE seis claves; la fecha de nacimiento entra, se usa para
 *     `mayorDeEdad` y no sale. La entrada que cuenta es la de `id_verifications[]` aprobada. El
 *     documento (PDC) sale SOLO con país, tipo y número (de `issuing_state`, `document_type` y
 *     `document_number`), para calcular su huella; sin uno de los tres, `null`.
 *  2. La mayoría de edad se calcula con `edadEn` y `EDAD_MIN_USO`: el día que cumple 18, sí; el día
 *     antes, no; sin fecha (o con una imposible), `null` (no habilita).
 *  3. Los estados de Didit, por un mapa CERRADO que tolera mayúsculas; uno desconocido es un error con
 *     el `session_id`.
 *  4. El cliente real (`fetch` doblado): `x-api-key`, lo que manda al crear, y errores TIPADOS sin el
 *     cuerpo de la respuesta: 401/403 clave, 404 no existe (al borrar es «hecho»), 409 informe, 5xx/429
 *     y tiempo agotado transitorios.
 *
 * Para romperlo: añadir una clave a `DecisionDidit` o devolver la fecha (rojo 1); usar `>` en vez de
 * `>=` (rojo 2); quitar el `toLowerCase` del mapa (rojo 3); meter el cuerpo en un error (rojo 4).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clienteDiditReal,
  DiditClaveRechazada,
  DiditEnInforme,
  DiditError,
  DiditNoExiste,
  DiditTransitorio,
  estadoDeDidit,
  EstadoDiditDesconocido,
  leerCuerpoDecision,
} from "../src/server/services/didit";

import { falso } from "./helpers/valores-falsos";

const AHORA = new Date("2026-12-04T12:00:00.000Z");
const CONFIG = {
  apiKey: falso("didit-api-cliente"),
  workflowId: "wf-1",
  entorno: "sandbox" as const,
};

const decision = (entradas: unknown[], extra: Record<string, unknown> = {}) => ({
  session_id: "s-1",
  status: "Approved",
  environment: "sandbox",
  vendor_data: "user-1",
  id_verifications: entradas,
  ...extra,
});
const entrada = (dob: unknown, extra: Record<string, unknown> = {}) => ({
  status: "Approved",
  first_name: "Marta",
  last_name: "Ruiz Gómez",
  full_name: "Marta Ruiz Gómez",
  date_of_birth: dob,
  document_number: "CAA000000",
  document_type: "Identity Card",
  issuing_state: "ESP",
  personal_number: "NO-SALE-NUNCA",
  expiration_date: "2031-01-01",
  portrait_image: "https://ejemplo.test/foto.jpg",
  ...extra,
});

describe("leerCuerpoDecision", () => {
  it("devuelve exactamente sus seis claves, y ni la fecha ni el resto del documento salen", () => {
    const d = leerCuerpoDecision(decision([entrada("1990-05-05")]), "s-1", AHORA);
    expect(Object.keys(d).sort()).toEqual([
      "documento",
      "entorno",
      "estado",
      "mayorDeEdad",
      "nombre",
      "vendorData",
    ]);
    expect(d).toEqual({
      estado: "APROBADA",
      entorno: "sandbox",
      vendorData: "user-1",
      nombre: { nombre: "Marta", apellidos: "Ruiz Gómez" },
      mayorDeEdad: true,
      documento: { pais: "ESP", tipo: "Identity Card", numero: "CAA000000" },
    });
    const todo = JSON.stringify(d);
    for (const fuera of ["1990", "NO-SALE-NUNCA", "2031", "foto.jpg"]) {
      expect(todo).not.toContain(fuera);
    }
  });

  it.each(["issuing_state", "document_type", "document_number"])(
    "sin %s, el documento es null (quien llama falla cerrada)",
    (campo) => {
      const d = leerCuerpoDecision(
        decision([entrada("1990-05-05", { [campo]: undefined })]),
        "s-1",
        AHORA,
      );
      expect(d.documento).toBeNull();
    },
  );

  it("el día que cumple 18, mayor; el día antes, no", () => {
    expect(leerCuerpoDecision(decision([entrada("2008-12-04")]), "s", AHORA).mayorDeEdad).toBe(
      true,
    );
    expect(leerCuerpoDecision(decision([entrada("2008-12-05")]), "s", AHORA).mayorDeEdad).toBe(
      false,
    );
  });

  it("sin fecha, o con una imposible, `null` (no habilita)", () => {
    for (const dob of [undefined, null, "", "05/05/1990", "2026-02-30", "2030-01-01"]) {
      expect(
        leerCuerpoDecision(decision([entrada(dob)]), "s", AHORA).mayorDeEdad,
        String(dob),
      ).toBe(null);
    }
  });

  it("cuenta la entrada APROBADA, aunque haya otras antes", () => {
    const d = leerCuerpoDecision(
      decision([
        entrada("2015-01-01", { status: "Declined", first_name: "Otra" }),
        entrada("1990-05-05"),
      ]),
      "s",
      AHORA,
    );
    expect(d.nombre?.nombre).toBe("Marta");
    expect(d.mayorDeEdad).toBe(true);
  });

  it("sin entrada aprobada, o sin nombre y apellidos, no hay nombre", () => {
    expect(
      leerCuerpoDecision(decision([entrada("1990-05-05", { status: "Declined" })]), "s", AHORA),
    ).toMatchObject({
      nombre: null,
      mayorDeEdad: null,
    });
    expect(
      leerCuerpoDecision(decision([entrada("1990-05-05", { last_name: null })]), "s", AHORA).nombre,
    ).toBe(null);
    expect(leerCuerpoDecision(decision([]), "s", AHORA).nombre).toBe(null);
  });
});

describe("los estados de Didit", () => {
  it.each([
    ["Not Started", "CREADA"],
    ["In Progress", "EN_CURSO"],
    ["In Review", "EN_REVISION"],
    ["Resubmitted", "REENVIADA"],
    ["Approved", "APROBADA"],
    ["APPROVED", "APROBADA"],
    ["Declined", "RECHAZADA"],
    ["Expired", "CADUCADA"],
    ["Abandoned", "ABANDONADA"],
    ["Kyc Expired", "DOCUMENTO_CADUCADO"],
  ])("«%s» → %s", (didit, propio) => {
    expect(estadoDeDidit(didit, "s")).toBe(propio);
  });

  it("uno desconocido es un error con el session_id, nunca una suposición", () => {
    for (const raro of ["Awaiting User", "Aprobado", 3, null]) {
      expect(() => estadoDeDidit(raro, "sesion-xyz")).toThrow(EstadoDiditDesconocido);
      expect(() => estadoDeDidit(raro, "sesion-xyz")).toThrow(/sesion-xyz/);
    }
  });
});

// ── el cliente real, con `fetch` doblado ─────────────────────────────────────────────────────────

const respuesta = (status: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("clienteDiditReal", () => {
  it("crear: POST con x-api-key, el workflow, vendor_data, both, la caducidad y metadata sin PII", async () => {
    const fetchFalso = vi.fn(async (..._a: unknown[]) =>
      respuesta(201, {
        session_id: "s-9",
        url: "https://verify.didit.me/x",
        status: "Not Started",
      }),
    );
    vi.stubGlobal("fetch", fetchFalso);
    const s = await clienteDiditReal.crearSesion(CONFIG, {
      vendorData: "user-1",
      language: "de",
      callback: "https://x.test/de/verificacion/vuelta",
      expiracionS: 7200,
    });
    expect(s).toEqual({ sessionId: "s-9", url: "https://verify.didit.me/x", estado: "CREADA" });
    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://verification.didit.me/v3/session/");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe(CONFIG.apiKey);
    expect(JSON.parse(init.body as string)).toEqual({
      workflow_id: "wf-1",
      vendor_data: "user-1",
      metadata: { v: 1 },
      language: "de",
      callback: "https://x.test/de/verificacion/vuelta",
      callback_method: "both",
      session_expiration_time: 7200,
    });
  });

  it.each([
    [401, DiditClaveRechazada],
    [403, DiditClaveRechazada],
    [404, DiditNoExiste],
    [429, DiditTransitorio],
    [500, DiditTransitorio],
    [503, DiditTransitorio],
    [400, DiditError],
  ])("leer: HTTP %i → su error, sin el cuerpo", async (status, Clase) => {
    vi.stubGlobal("fetch", async () => respuesta(status, { detail: "CUERPO-QUE-NO-SALE" }));
    const p = clienteDiditReal.leerDecision(CONFIG, "s-1", AHORA);
    await expect(p).rejects.toBeInstanceOf(Clase);
    await expect(clienteDiditReal.leerDecision(CONFIG, "s-1", AHORA)).rejects.not.toThrow(
      /CUERPO-QUE-NO-SALE/,
    );
  });

  it("tiempo agotado o red caída → transitorio", async () => {
    vi.stubGlobal("fetch", async () => {
      throw Object.assign(new Error("x"), { name: "TimeoutError" });
    });
    await expect(clienteDiditReal.leerDecision(CONFIG, "s-1", AHORA)).rejects.toBeInstanceOf(
      DiditTransitorio,
    );
  });

  it("borrar: 200 hecho; 404 también (ya no existe); 409 in_filed_report → informe; 503 → transitorio", async () => {
    vi.stubGlobal("fetch", async () => respuesta(200, { session_id: "s-1" }));
    await expect(clienteDiditReal.borrarSesion(CONFIG, "s-1")).resolves.toBeUndefined();
    vi.stubGlobal("fetch", async () => respuesta(404, { detail: "Not found." }));
    await expect(clienteDiditReal.borrarSesion(CONFIG, "s-1")).resolves.toBeUndefined();
    vi.stubGlobal("fetch", async () => respuesta(409, { code: "in_filed_report" }));
    await expect(clienteDiditReal.borrarSesion(CONFIG, "s-1")).rejects.toBeInstanceOf(
      DiditEnInforme,
    );
    vi.stubGlobal("fetch", async () => respuesta(503, {}));
    await expect(clienteDiditReal.borrarSesion(CONFIG, "s-1")).rejects.toBeInstanceOf(
      DiditTransitorio,
    );
  });

  it("borrar NO retiene la plantilla de la cara", async () => {
    const fetchFalso = vi.fn(async (..._a: unknown[]) => respuesta(200, {}));
    vi.stubGlobal("fetch", fetchFalso);
    await clienteDiditReal.borrarSesion(CONFIG, "s-1");
    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://verification.didit.me/v3/session/s-1/delete/");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body as string)).toEqual({ retain_face_embeddings: false });
  });
});
