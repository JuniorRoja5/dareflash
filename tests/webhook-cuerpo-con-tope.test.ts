/**
 * EL TOPE DEL CUERPO DEL WEBHOOK CORTA LA LECTURA (PV2, corrección del 5 dic).
 *
 * El webhook de Didit no tiene autenticación más que la firma, y la firma se calcula sobre el cuerpo:
 * hay que leerlo. Leerlo ENTERO (`arrayBuffer()`) antes de mirar su tamaño dejaba que un cuerpo enorme
 * sin `Content-Length` (o mintiendo) agotara la memoria del servidor. `leerCuerpoConTope` lo lee a trozos
 * y deja de pedir en cuanto pasa del tope.
 *
 *  1. Un flujo SIN `Content-Length`, de tope + 1 MB en trozos de 64 KB → 413, y lo entregado no pasa del
 *     tope más un trozo.
 *  2. Un `Content-Length` declarado de más → 413 sin leer nada.
 *  3. Un cuerpo justo en el tope → se lee entero.
 *
 * Para romperlo: volver a `await req.arrayBuffer()` en la ruta (rojo 1: lo entregado llega al total).
 */
import { describe, expect, it, vi } from "vitest";

import { VERIFICACION_WEBHOOK_MAX_BYTES } from "../src/config/constants";
import { leerCuerpoConTope } from "../src/server/http/leer-cuerpo-con-tope";

vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      DIDIT_WEBHOOK_SECRET: falso("tope-webhook"),
      DIDIT_ENTORNO: "live",
      DIDIT_APP_ID: "app-1",
    },
  };
});
const { POST: webhook } = await import("../src/app/api/verificacion/webhook/route");

const TROZO = 64 * 1024;

/** Un flujo de `total` bytes en trozos de 64 KB que cuenta lo que entrega (sin leer por adelantado). */
function flujoQueCuenta(total: number) {
  const cuenta = { entregados: 0 };
  const flujo = new ReadableStream<Uint8Array>(
    {
      pull(control) {
        if (cuenta.entregados >= total) {
          control.close();
          return;
        }
        const n = Math.min(TROZO, total - cuenta.entregados);
        cuenta.entregados += n;
        control.enqueue(new Uint8Array(n));
      },
    },
    { highWaterMark: 0 },
  );
  return { flujo, cuenta };
}

const peticion = (cuerpo: ReadableStream<Uint8Array>, cabeceras: Record<string, string> = {}) =>
  new Request("https://x.test/api/verificacion/webhook", {
    method: "POST",
    headers: cabeceras,
    body: cuerpo,
    // Un cuerpo en flujo exige `duplex` en el `Request` de Node.
    ...({ duplex: "half" } as object),
  });

describe("el tope corta la lectura", () => {
  it("un flujo sin Content-Length de tope + 1 MB → 413, y no se lee más allá del tope + un trozo", async () => {
    const total = VERIFICACION_WEBHOOK_MAX_BYTES + 1024 * 1024;
    const { flujo, cuenta } = flujoQueCuenta(total);
    const res = await webhook(peticion(flujo));
    expect(res.status).toBe(413);
    expect(cuenta.entregados).toBeLessThanOrEqual(VERIFICACION_WEBHOOK_MAX_BYTES + TROZO);
    expect(cuenta.entregados).toBeLessThan(total);
  });

  it("un Content-Length declarado de más → 413 sin leer nada", async () => {
    const { flujo, cuenta } = flujoQueCuenta(10 * TROZO);
    const res = await webhook(
      peticion(flujo, { "content-length": String(VERIFICACION_WEBHOOK_MAX_BYTES + 1) }),
    );
    expect(res.status).toBe(413);
    expect(cuenta.entregados).toBe(0);
  });

  it("un cuerpo justo en el tope se lee entero", async () => {
    const { flujo, cuenta } = flujoQueCuenta(VERIFICACION_WEBHOOK_MAX_BYTES);
    const r = await leerCuerpoConTope(peticion(flujo), VERIFICACION_WEBHOOK_MAX_BYTES);
    expect(r).toBeInstanceOf(Uint8Array);
    expect((r as Uint8Array).byteLength).toBe(VERIFICACION_WEBHOOK_MAX_BYTES);
    expect(cuenta.entregados).toBe(VERIFICACION_WEBHOOK_MAX_BYTES);
  });

  it("un byte por encima del tope ya no", async () => {
    const { flujo } = flujoQueCuenta(VERIFICACION_WEBHOOK_MAX_BYTES + 1);
    expect(await leerCuerpoConTope(peticion(flujo), VERIFICACION_WEBHOOK_MAX_BYTES)).toBe(
      "DEMASIADO_GRANDE",
    );
  });
});
