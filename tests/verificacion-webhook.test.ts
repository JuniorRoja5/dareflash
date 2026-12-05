/**
 * EL WEBHOOK DE DIDIT (PV2): firma sobre los bytes crudos, ventana de tiempo, entorno, y que solo encola.
 *
 *  1. Firma: un byte cambiado → 401; la cabecera de otro largo → 401 sin excepción; el secreto ANTERIOR
 *     vale solo por `X-Signature-Previous`; `X-Signature-Simple` no cuenta para nada.
 *  2. Tiempo: `X-Timestamp` a 301 s → 401; el `timestamp` del cuerpo distinto de la cabecera → 401.
 *  3. Otro entorno u otra aplicación → 200 y nada encolado. Sesión desconocida → 200 y nada (nunca 404).
 *     `vendor_data` ajeno → 200 y nada. Not Started / In Progress → 200 sin job.
 *  4. Lo bueno encola UN job con `didit:{event_id}`; el mismo evento dos veces, uno. Su payload es SOLO
 *     `{ verificacionId }`.
 *  5. Por la ruta: sin configuración → 503; un cuerpo de más de 2 MB → 413.
 *
 * Para romperlo: comparar la firma con `===` o sobre el JSON reserializado (rojo 1); medir la ventana
 * con la cabecera sin compararla con el cuerpo (rojo 2); devolver 404 a una sesión desconocida (rojo 3);
 * meter el cuerpo en el payload (rojo 4).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { ConfigWebhookDidit } from "../src/server/didit-config";
import { firmaDe, procesarWebhookDidit } from "../src/server/services/verificacion-webhook";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";
import { falso } from "./helpers/valores-falsos";

const H = vi.hoisted(() => ({
  prisma: null as unknown as PrismaClient,
  env: {} as Record<string, unknown>,
}));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  get env() {
    return H.env;
  },
}));
const { POST: webhook } = await import("../src/app/api/verificacion/webhook/route");

const AHORA = new Date("2026-12-04T12:00:00.000Z");
const TS = Math.floor(AHORA.getTime() / 1000);
const SECRETO = falso("didit-webhook-secreto");
const ANTERIOR = falso("didit-webhook-anterior");
const CONFIG: ConfigWebhookDidit = {
  secreto: SECRETO,
  secretoAnterior: null,
  entorno: "live" as const,
  appId: "app-1",
};

let prisma: PrismaClient;
let userId: string;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
  userId = await crearUsuario(prisma);
  await prisma.verificacionIdentidad.create({
    data: { userId, diditSessionId: "s-1", entorno: "live", estado: "EN_CURSO" },
  });
});

const evento = (extra: Record<string, unknown> = {}) => ({
  event_id: "ev-1",
  webhook_type: "status.updated",
  timestamp: TS,
  created_at: TS - 5,
  application_id: "app-1",
  environment: "live",
  session_id: "s-1",
  status: "Approved",
  vendor_data: userId,
  decision: { id_verifications: [{ document_number: "NO-SALE", date_of_birth: "1990-05-05" }] },
  ...extra,
});

/** Un webhook firmado como lo firma Didit (HMAC-SHA256 en hex de los bytes), con sus cabeceras. */
function firmado(
  cuerpo: unknown,
  o: {
    secreto?: string;
    ts?: number;
    cabeceras?: Record<string, string>;
    tocar?: (b: Buffer) => void;
  } = {},
) {
  const bytes = Buffer.from(JSON.stringify(cuerpo), "utf8");
  const firma = firmaDe(bytes, o.secreto ?? SECRETO);
  o.tocar?.(bytes);
  return {
    cuerpo: new Uint8Array(bytes),
    cabeceras: new Headers({
      "x-timestamp": String(o.ts ?? TS),
      "x-signature": firma,
      ...o.cabeceras,
    }),
  };
}

const procesar = (e: ReturnType<typeof firmado>, config: ConfigWebhookDidit = CONFIG) =>
  procesarWebhookDidit(prisma, config, e, AHORA);
const jobs = () => prisma.job.findMany({ where: { type: "VERIFICACION_SINCRONIZAR" } });

describe("la firma, sobre los bytes crudos", () => {
  it("bien firmado: 200 y UN job", async () => {
    expect(await procesar(firmado(evento()))).toEqual({ status: 200, resultado: "encolado" });
    expect(await jobs()).toHaveLength(1);
  });

  it("un byte cambiado → 401 y nada (y el JSON sigue siendo válido: el rechazo es de la firma)", async () => {
    // Se cambia UN byte dentro de un valor («ev-1» → «ev-0»): el cuerpo sigue siendo un evento
    // válido que se encolaría. Cambiar un `}` lo rompía y el 401 llegaba por el parseo, no por la firma.
    const e = firmado(evento(), {
      tocar: (b) => {
        const i = b.indexOf("ev-1");
        b[i + 3] = "0".charCodeAt(0);
      },
    });
    expect(JSON.parse(Buffer.from(e.cuerpo).toString("utf8")).event_id).toBe("ev-0");
    expect(await procesar(e)).toEqual({ status: 401, resultado: "firma_invalida" });
    expect(await jobs()).toHaveLength(0);
  });

  it("una firma de otro largo → 401, sin excepción", async () => {
    const e = firmado(evento(), { cabeceras: { "x-signature": "abc" } });
    await expect(procesar(e)).resolves.toMatchObject({ status: 401 });
  });

  it("con el secreto ANTERIOR: vale por X-Signature-Previous, y solo si está configurado", async () => {
    const conAnterior = { ...CONFIG, secretoAnterior: ANTERIOR };
    const bytes = Buffer.from(JSON.stringify(evento()), "utf8");
    const e = {
      cuerpo: new Uint8Array(bytes),
      cabeceras: new Headers({
        "x-timestamp": String(TS),
        "x-signature": "0".repeat(64),
        "x-signature-previous": firmaDe(bytes, ANTERIOR),
      }),
    };
    expect((await procesar(e, conAnterior)).status).toBe(200);
    expect((await procesar(e)).status).toBe(401);
  });

  it("X-Signature-Simple no cuenta para nada", async () => {
    const e = firmado(evento(), {
      cabeceras: { "x-signature": "", "x-signature-simple": firmaDe(Buffer.from("x"), SECRETO) },
    });
    expect((await procesar(e)).status).toBe(401);
  });
});

describe("el tiempo", () => {
  it("sin X-Timestamp → 401", async () => {
    const e = firmado(evento());
    e.cabeceras.delete("x-timestamp");
    expect((await procesar(e)).status).toBe(401);
  });

  it("a 301 s → 401; a 300 s, vale", async () => {
    expect(
      (await procesar(firmado(evento({ timestamp: TS - 301 }), { ts: TS - 301 }))).status,
    ).toBe(401);
    expect(
      (await procesar(firmado(evento({ timestamp: TS - 300 }), { ts: TS - 300 }))).status,
    ).toBe(200);
  });

  it("el timestamp del cuerpo (firmado) distinto del de la cabecera → 401", async () => {
    expect((await procesar(firmado(evento({ timestamp: TS - 10 }), { ts: TS }))).status).toBe(401);
  });
});

describe("lo ajeno: 200 y nada", () => {
  it.each([
    ["environment sandbox con DIDIT_ENTORNO=live", { environment: "sandbox" }],
    ["otra aplicación", { application_id: "app-ajena" }],
    ["sesión desconocida (p. ej. la de prueba de la consola)", { session_id: "s-de-nadie" }],
    ["vendor_data de otra cuenta", { vendor_data: "otra-cuenta" }],
    ["otro tipo de webhook", { webhook_type: "data.updated" }],
    ["Not Started", { status: "Not Started" }],
    ["In Progress", { status: "In Progress" }],
  ])("%s", async (_caso, extra) => {
    const r = await procesar(firmado(evento(extra)));
    expect(r.status).toBe(200);
    expect(await jobs()).toHaveLength(0);
  });
});

describe("encola, y solo eso", () => {
  it("el mismo event_id dos veces → un solo job", async () => {
    await procesar(firmado(evento()));
    await procesar(firmado(evento({ status: "Declined" })));
    expect(await jobs()).toHaveLength(1);
  });

  it("sin event_id, la clave es sesión + estado + created_at", async () => {
    await procesar(firmado(evento({ event_id: undefined })));
    await procesar(firmado(evento({ event_id: undefined })));
    await procesar(firmado(evento({ event_id: undefined, status: "Declined" })));
    const claves = (await jobs()).map((j) => j.idempotencyKey).sort();
    expect(claves).toEqual([`didit:s-1:Approved:${TS - 5}`, `didit:s-1:Declined:${TS - 5}`]);
  });

  it("el payload es SOLO { verificacionId }: nada del cuerpo", async () => {
    await procesar(firmado(evento()));
    const [job] = await jobs();
    const fila = await prisma.verificacionIdentidad.findUniqueOrThrow({
      where: { diditSessionId: "s-1" },
    });
    expect(job!.payload).toEqual({ verificacionId: fila.id });
    expect(job!.idempotencyKey).toBe("didit:ev-1");
    expect(JSON.stringify(job)).not.toMatch(/NO-SALE|1990/);
  });
});

describe("por la ruta", () => {
  const pedir = (e: ReturnType<typeof firmado>, extra: Record<string, string> = {}) => {
    const cabeceras = new Headers(e.cabeceras);
    for (const [k, v] of Object.entries(extra)) cabeceras.set(k, v);
    return webhook(
      new Request("https://x.test/api/verificacion/webhook", {
        method: "POST",
        headers: cabeceras,
        body: Buffer.from(e.cuerpo),
      }),
    );
  };

  it("sin configuración → 503", async () => {
    H.env = {};
    expect((await pedir(firmado(evento()))).status).toBe(503);
    expect(await jobs()).toHaveLength(0);
  });

  it("configurada: la ruta lee los bytes crudos y encola", async () => {
    H.env = {
      DIDIT_WEBHOOK_SECRET: SECRETO,
      DIDIT_ENTORNO: "live",
      DIDIT_APP_ID: "app-1",
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AHORA);
    try {
      expect((await pedir(firmado(evento()))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    expect(await jobs()).toHaveLength(1);
  });

  it("un cuerpo de más de 2 MB → 413, antes de leerlo", async () => {
    H.env = { DIDIT_WEBHOOK_SECRET: SECRETO, DIDIT_ENTORNO: "live", DIDIT_APP_ID: "app-1" };
    const r = await pedir(firmado(evento()), { "content-length": String(3 * 1024 * 1024) });
    expect(r.status).toBe(413);
  });
});
