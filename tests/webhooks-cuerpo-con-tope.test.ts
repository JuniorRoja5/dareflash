/**
 * TODOS LOS WEBHOOKS LEEN EL CUERPO CON UN TOPE QUE CORTA LA LECTURA (PW2, 6 dic).
 *
 * Un webhook no tiene más autenticación que la firma, y la firma se calcula sobre el cuerpo: hay que
 * leerlo antes de saber si es de quien dice. Leerlo ENTERO (`req.text()`) dejaba que un cuerpo enorme
 * sin `Content-Length` (o mintiendo) agotara la memoria del servidor. Pasaba en los tres de Stripe; el de
 * Didit ya se corrigió en la PV2 (`webhook-cuerpo-con-tope`).
 *
 *  1. CENSO (AST, sin comentarios): toda `src/app/api/**\/webhook/route.ts` llama a
 *     `leerCuerpoConTope(…, WEBHOOK_MAX_BYTES)` y ninguna llama a `.text()`, `.arrayBuffer()`, `.json()`,
 *     `.formData()` ni `.blob()` (sobre nada: en un webhook no hay otra cosa que leer que la petición). Un
 *     webhook nuevo sin el helper → rojo con su fichero.
 *  2. En cada uno de los tres de Stripe: un flujo sin `Content-Length` de tope + 1 MB → 413, y no se lee
 *     más allá del tope + un trozo; un `Content-Length` declarado de más → 413 sin leer nada.
 *  3. Firma VÁLIDA (del SDK de Stripe) sobre un cuerpo con «Pérez» en la metadata → aceptada: los bytes
 *     llegan a la firma tal cual, sin pasar por otra codificación.
 *
 * Para romperlo: volver a `await req.text()` en cualquiera de los tres (rojo 1 por el censo; y rojo 2,
 * que lo entregado llega al total).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import Stripe from "stripe";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { WEBHOOK_MAX_BYTES } from "../src/config/constants";

import { falso } from "./helpers/valores-falsos";

vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/config/env", async () => {
  const { falso } = await import("./helpers/valores-falsos");
  return {
    env: {
      STRIPE_SECRET_KEY: falso("clave-stripe-tope"),
      STRIPE_WEBHOOK_SECRET: falso("tope-boost"),
      STRIPE_WEBHOOK_SECRET_VIP: falso("tope-vip"),
      STRIPE_WEBHOOK_SECRET_CREDITOS: falso("tope-creditos"),
    },
  };
});

const { POST: boost } = await import("../src/app/api/boost/webhook/route");
const { POST: vip } = await import("../src/app/api/vip/webhook/route");
const { POST: creditos } = await import("../src/app/api/empresa/creditos/webhook/route");

const RAIZ = process.cwd();
const rel = (abs: string) => path.relative(RAIZ, abs).replaceAll("\\", "/");
const LECTURAS = new Set(["text", "arrayBuffer", "json", "formData", "blob"]);

function rutasWebhook(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return rutasWebhook(p);
    return n === "route.ts" && path.basename(dir) === "webhook" ? [p] : [];
  });
}

/** Lo que importa del fichero: llamadas al helper (con su 2.º argumento) y lecturas del cuerpo. */
function censar(abs: string) {
  const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
  const tope: string[] = [];
  const lecturas: string[] = [];
  const visitar = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const c = n.expression;
      if (ts.isIdentifier(c) && c.text === "leerCuerpoConTope") {
        tope.push(n.arguments[1]?.getText(sf) ?? "(sin tope)");
      }
      if (ts.isPropertyAccessExpression(c) && LECTURAS.has(c.name.text)) {
        lecturas.push(c.getText(sf));
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return { tope, lecturas };
}

describe("censo: todo webhook lee con leerCuerpoConTope", () => {
  const rutas = rutasWebhook(path.join(RAIZ, "src/app/api")).map((abs) => ({
    fichero: rel(abs),
    ...censar(abs),
  }));

  it("encuentra los cuatro de hoy (si no, no probaría nada)", () => {
    expect(rutas.map((r) => r.fichero).sort()).toEqual([
      "src/app/api/boost/webhook/route.ts",
      "src/app/api/empresa/creditos/webhook/route.ts",
      "src/app/api/verificacion/webhook/route.ts",
      "src/app/api/vip/webhook/route.ts",
    ]);
  });

  it.each(rutas)("$fichero llama a leerCuerpoConTope con WEBHOOK_MAX_BYTES", (r) => {
    expect(r.tope, `${r.fichero} no lee con leerCuerpoConTope(…, WEBHOOK_MAX_BYTES)`).toEqual([
      "WEBHOOK_MAX_BYTES",
    ]);
  });

  it.each(rutas)("$fichero no lee el cuerpo de ninguna otra forma", (r) => {
    expect(r.lecturas, `${r.fichero} lee el cuerpo sin tope`).toEqual([]);
  });
});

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

const peticion = (
  cuerpo: ReadableStream<Uint8Array> | string,
  cabeceras: Record<string, string> = {},
) =>
  new Request("https://x.test/api/webhook", {
    method: "POST",
    headers: cabeceras,
    body: cuerpo,
    // Un cuerpo en flujo exige `duplex` en el `Request` de Node.
    ...({ duplex: "half" } as object),
  });

const WEBHOOKS = [
  { nombre: "boost", post: boost, secreto: falso("tope-boost") },
  { nombre: "vip", post: vip, secreto: falso("tope-vip") },
  { nombre: "creditos", post: creditos, secreto: falso("tope-creditos") },
] as const;

describe.each(WEBHOOKS)("webhook de $nombre", (w) => {
  it("un flujo sin Content-Length de tope + 1 MB → 413, sin leer más allá del tope + un trozo", async () => {
    const total = WEBHOOK_MAX_BYTES + 1024 * 1024;
    const { flujo, cuenta } = flujoQueCuenta(total);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await w.post(peticion(flujo));
    expect(res.status).toBe(413);
    expect(cuenta.entregados).toBeLessThanOrEqual(WEBHOOK_MAX_BYTES + TROZO);
    expect(cuenta.entregados).toBeLessThan(total);
    // Se ve en el log, con el tamaño y sin el cuerpo.
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`${WEBHOOK_MAX_BYTES} bytes`));
    error.mockRestore();
  });

  it("un Content-Length declarado de más → 413 sin leer nada", async () => {
    const { flujo, cuenta } = flujoQueCuenta(10 * TROZO);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await w.post(peticion(flujo, { "content-length": String(WEBHOOK_MAX_BYTES + 1) }));
    expect(res.status).toBe(413);
    expect(cuenta.entregados).toBe(0);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(`Content-Length: ${WEBHOOK_MAX_BYTES + 1}`),
    );
    error.mockRestore();
  });

  it("una firma válida sobre un cuerpo con «Pérez» se acepta (los bytes no se recodifican)", async () => {
    // Un tipo de evento que el webhook ignora: aceptarlo (200) exige haber pasado la firma; con la firma
    // mala sería 400. Así no hace falta base de datos.
    const cuerpo = JSON.stringify({
      id: "evt_tope",
      type: "customer.created",
      data: { object: { id: "cus_1", metadata: { titular: "Pérez Núñez — ✓" } } },
    });
    const firma = Stripe.webhooks.generateTestHeaderString({ payload: cuerpo, secret: w.secreto });
    const res = await w.post(
      peticion(cuerpo, { "content-type": "application/json", "stripe-signature": firma }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ignorado: "customer.created" });
  });
});
