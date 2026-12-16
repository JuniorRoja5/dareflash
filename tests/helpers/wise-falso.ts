/**
 * UN WISE FALSO (PCI): un servidor HTTP local que responde con respuestas REALES de Wise guardadas en
 * `tests/fixtures/wise/` (sacadas de `api.wise.com` sin token, en diciembre de 2026). La CI no llama a
 * Wise: llama a esto.
 *
 *  - `GET  /v1/currencies` → `monedas.json`.
 *  - `GET  /v1/account-requirements?source=USD&target=<MON>&sourceAmount=100` →
 *    `requisitos-<MON>-<idioma>.json` (el idioma, de `Accept-Language`; si no hay fichero en ese idioma,
 *    el castellano). Una moneda sin fichero responde `[]`, como Wise con una que no paga (CUP).
 *  - `POST` a la misma URL (el refresco) → con USD, uno de los tipos de ABA/SWIFT y la dirección en EE.
 *    UU., `refresco-USD-aba-US-es.json` (el de verdad: aparece `address.state`); si no, lo mismo que el GET.
 *
 * Y se le puede ESTROPEAR (`modo`): caído (503), lento (no responde a tiempo), enorme (un cuerpo sin fin
 * y sin `Content-Length`) o basura (algo que no es JSON). Apunta cada petición en `peticiones`.
 */
import { readFileSync, existsSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const FIXTURES = join(__dirname, "..", "fixtures", "wise");

export type ModoWiseFalso = "normal" | "caido" | "lento" | "enorme" | "basura";

export interface PeticionWise {
  metodo: string;
  ruta: string;
  idioma: string | null;
  cuerpo: unknown;
}

export interface WiseFalso {
  base: string;
  modo: ModoWiseFalso;
  peticiones: PeticionWise[];
  cerrar(): Promise<void>;
}

export function fixtureWise(nombre: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, nombre), "utf8")) as unknown;
}

function leerCuerpo(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let datos = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (datos += c));
    req.on("end", () => resolve(datos));
    req.on("error", reject);
  });
}

const TIPOS_CON_ESTADO = new Set(["aba", "fedwire_local", "swift_code"]);

export async function levantarWiseFalso(): Promise<WiseFalso> {
  const estado: WiseFalso = {
    base: "",
    modo: "normal",
    peticiones: [],
    cerrar: async () => {},
  };

  const servidor = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const idioma = (req.headers["accept-language"] as string | undefined) ?? null;
      const texto = req.method === "POST" ? await leerCuerpo(req) : "";
      const cuerpo: unknown = texto ? (JSON.parse(texto) as unknown) : null;
      estado.peticiones.push({ metodo: req.method ?? "", ruta: req.url ?? "", idioma, cuerpo });

      if (estado.modo === "caido") {
        res.writeHead(503).end();
        return;
      }
      if (estado.modo === "lento") {
        // No responde: el cliente corta por su tiempo máximo. Se cierra al cerrar el servidor.
        return;
      }
      if (estado.modo === "basura") {
        res.writeHead(200, { "Content-Type": "application/json" }).end("<html>no</html>");
        return;
      }
      if (estado.modo === "enorme") {
        res.writeHead(200, { "Content-Type": "application/json" });
        const trozo = "x".repeat(64 * 1024);
        let enviados = 0;
        const enviar = () => {
          while (enviados < 64) {
            enviados += 1;
            if (!res.write(trozo)) {
              res.once("drain", enviar);
              return;
            }
          }
          res.end();
        };
        enviar();
        return;
      }

      const responder = (json: unknown) =>
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(json));

      if (req.method === "GET" && url.pathname === "/v1/currencies") {
        responder(fixtureWise("monedas.json"));
        return;
      }
      if (url.pathname === "/v1/account-requirements") {
        const moneda = url.searchParams.get("target") ?? "";
        const lengua = (idioma ?? "es").slice(0, 2);
        const propio = `requisitos-${moneda}-${lengua}.json`;
        const enEs = `requisitos-${moneda}-es.json`;
        const base = existsSync(join(FIXTURES, propio))
          ? fixtureWise(propio)
          : existsSync(join(FIXTURES, enEs))
            ? fixtureWise(enEs)
            : [];
        if (req.method === "POST") {
          const c = (cuerpo ?? {}) as {
            type?: string;
            details?: { address?: { country?: string } };
          };
          if (
            moneda === "USD" &&
            TIPOS_CON_ESTADO.has(c.type ?? "") &&
            c.details?.address?.country === "US"
          ) {
            responder(fixtureWise("refresco-USD-aba-US-es.json"));
            return;
          }
        }
        responder(base);
        return;
      }
      res.writeHead(404).end();
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });

  await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  const { port } = servidor.address() as AddressInfo;
  estado.base = `http://127.0.0.1:${port}`;
  estado.cerrar = () =>
    new Promise<void>((resolve) => {
      servidor.closeAllConnections();
      servidor.close(() => resolve());
    });
  return estado;
}
