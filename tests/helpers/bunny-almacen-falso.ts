/**
 * UN BUNNY STORAGE FALSO (PBK): un servidor HTTP de verdad que imita su API —subir (PUT), bajar (GET),
 * listar un directorio (GET con barra final) y borrar (DELETE)— con la cabecera `AccessKey`. La CI no
 * toca Bunny nunca: los tests de las copias hablan con esto por HTTP, con el mismo cliente que producción.
 *
 * Imita también lo que importa de su comportamiento:
 *  - `AccessKey` equivocada → 401;
 *  - la cabecera `Checksum` (sha256 en hex mayúsculas) que no casa con lo recibido → 400 y NO guarda nada;
 *  - un directorio que no existe se lista como 404.
 *
 * Y los fallos que se le pueden pedir: estar CAÍDO las N próximas peticiones (503), devolver al BAJAR
 * otros bytes que los guardados (un checksum distinto al verificar), o no aceptar subidas.
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface BunnyFalso {
  base: string;
  zona: string;
  clave: string;
  /** Lo guardado, por ruta dentro de la zona (sin barra inicial). */
  ficheros: Map<string, Buffer>;
  /** Cada petición: método, ruta y si traía la clave buena. */
  peticiones: { metodo: string; ruta: string; conClave: boolean }[];
  /** Las próximas N peticiones responden 503 (Bunny caído). */
  caidas: number;
  /** Al bajar, devolver bytes alterados (para el checksum distinto). */
  corromperAlBajar: boolean;
  /** Todas las subidas responden 503. */
  sinSubidas: boolean;
  cerrar(): Promise<void>;
}

export async function arrancarBunnyFalso(clave: string, zona = "zona-prueba"): Promise<BunnyFalso> {
  const estado = {
    ficheros: new Map<string, Buffer>(),
    peticiones: [] as BunnyFalso["peticiones"],
    caidas: 0,
    corromperAlBajar: false,
    sinSubidas: false,
  };
  const servidor: Server = createServer((req, res) => {
    const trozos: Buffer[] = [];
    req.on("data", (d: Buffer) => trozos.push(d));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://falso");
      const partes = decodeURIComponent(url.pathname).split("/").filter(Boolean);
      const conClave = req.headers["accesskey"] === clave;
      const esDir = url.pathname.endsWith("/");
      const ruta = partes.slice(1).join("/");
      estado.peticiones.push({ metodo: req.method ?? "?", ruta, conClave });
      const responder = (codigo: number, cuerpo?: unknown) => {
        res.statusCode = codigo;
        if (cuerpo === undefined) return res.end();
        if (Buffer.isBuffer(cuerpo)) return res.end(cuerpo);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(cuerpo));
      };
      if (estado.caidas > 0) {
        estado.caidas--;
        return responder(503, { HttpCode: 503, Message: "Service Unavailable" });
      }
      if (partes[0] !== zona || !conClave)
        return responder(401, { HttpCode: 401, Message: "Unauthorized" });

      if (req.method === "PUT") {
        if (estado.sinSubidas)
          return responder(503, { HttpCode: 503, Message: "Service Unavailable" });
        const cuerpo = Buffer.concat(trozos);
        const esperado = req.headers["checksum"];
        const real = createHash("sha256").update(cuerpo).digest("hex").toUpperCase();
        if (typeof esperado === "string" && esperado !== real) {
          return responder(400, { HttpCode: 400, Message: "Checksum mismatch" });
        }
        estado.ficheros.set(ruta, cuerpo);
        return responder(201, { HttpCode: 201, Message: "File uploaded." });
      }
      if (req.method === "GET" && esDir) {
        const prefijo = ruta ? `${ruta}/` : "";
        const hijos = new Map<string, { esDir: boolean; bytes: number }>();
        for (const [n, b] of estado.ficheros) {
          if (!n.startsWith(prefijo)) continue;
          const resto = n.slice(prefijo.length).split("/");
          if (resto.length === 1) hijos.set(resto[0]!, { esDir: false, bytes: b.length });
          else if (!hijos.has(resto[0]!)) hijos.set(resto[0]!, { esDir: true, bytes: 0 });
        }
        if (hijos.size === 0 && ruta)
          return responder(404, { HttpCode: 404, Message: "Not found" });
        return responder(
          200,
          [...hijos].map(([ObjectName, h]) => ({
            Guid: "00000000-0000-0000-0000-000000000000",
            StorageZoneName: zona,
            Path: `/${zona}/${prefijo}`,
            ObjectName,
            Length: h.bytes,
            LastChanged: "2026-12-11T03:15:00.000",
            IsDirectory: h.esDir,
          })),
        );
      }
      if (req.method === "GET") {
        const b = estado.ficheros.get(ruta);
        if (!b) return responder(404, { HttpCode: 404, Message: "Not found" });
        if (estado.corromperAlBajar) {
          const otro = Buffer.from(b);
          otro[Math.floor(otro.length / 2)]! ^= 0xff;
          return responder(200, otro);
        }
        return responder(200, b);
      }
      if (req.method === "DELETE") {
        const habia = estado.ficheros.delete(ruta);
        return responder(habia ? 200 : 404, { HttpCode: habia ? 200 : 404, Message: "" });
      }
      return responder(405);
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", () => r()));
  const { port } = servidor.address() as AddressInfo;
  const falso: BunnyFalso = {
    base: `http://127.0.0.1:${port}`,
    zona,
    clave,
    get ficheros() {
      return estado.ficheros;
    },
    get peticiones() {
      return estado.peticiones;
    },
    get caidas() {
      return estado.caidas;
    },
    set caidas(n: number) {
      estado.caidas = n;
    },
    get corromperAlBajar() {
      return estado.corromperAlBajar;
    },
    set corromperAlBajar(v: boolean) {
      estado.corromperAlBajar = v;
    },
    get sinSubidas() {
      return estado.sinSubidas;
    },
    set sinSubidas(v: boolean) {
      estado.sinSubidas = v;
    },
    cerrar: () => new Promise<void>((r) => servidor.close(() => r())),
  };
  return falso;
}
