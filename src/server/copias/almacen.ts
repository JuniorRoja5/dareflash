/**
 * EL DESTINO DE LAS COPIAS: Bunny Storage por su API HTTP (PBK). Cuatro operaciones y nada más: listar un
 * directorio, subir, bajar y borrar. Sin SDK: es `fetch` con la cabecera `AccessKey`.
 *
 * LA CLAVE DE LA ZONA NO SALE NUNCA de aquí. Va solo en la cabecera, y los errores los escribe este
 * módulo con la operación, la ruta y el código HTTP: ni la URL entera (que no la lleva, pero por si
 * acaso) ni el cuerpo de la respuesta.
 *
 * La SUBIDA manda la cabecera `Checksum` (sha256 en hex MAYÚSCULAS, como pide Bunny): el servidor lo
 * compara con lo que recibe y RECHAZA la subida si no casa. Así un fichero que llega a medias o cambiado
 * no se guarda. Después, quien sube vuelve a bajarlo y compara (ver `copias/copia`): son dos redes
 * distintas, la de Bunny al recibir y la nuestra al leer lo que quedó guardado.
 */
import "server-only";

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface ObjetoAlmacen {
  /** Ruta completa dentro de la zona, sin barra inicial (`bd/2026/12/…`). */
  nombre: string;
  esDirectorio: boolean;
  bytes: number;
}

export interface AlmacenCopias {
  /** Lo que hay en un directorio (sin barra final). Un directorio que no existe = vacío. */
  listar(dir: string): Promise<ObjetoAlmacen[]>;
  /** Sube un fichero local con su sha256 (hex). Bunny lo rechaza si no casa. */
  subir(ruta: string, fichero: string, sha256: string): Promise<void>;
  /** Baja un objeto a un fichero local y devuelve el sha256 (hex, minúsculas) de lo bajado. */
  bajar(ruta: string, destino: string): Promise<string>;
  /** Borra un objeto. Si ya no estaba, también vale (borrar es idempotente). */
  borrar(ruta: string): Promise<void>;
}

/** Un fallo hablando con el destino. `estado` es el código HTTP, o `null` si no hubo respuesta. */
export class ErrorAlmacen extends Error {
  constructor(
    readonly operacion: "listar" | "subir" | "bajar" | "borrar",
    readonly ruta: string,
    readonly estado: number | null,
    causa?: string,
  ) {
    super(
      `Bunny Storage: ${operacion} «${ruta}» falló` +
        (estado === null ? ` (sin respuesta${causa ? `: ${causa}` : ""})` : ` (HTTP ${estado})`),
    );
    this.name = "ErrorAlmacen";
  }
}

export interface ConfigAlmacen {
  /** `https://storage.bunnycdn.com` (en los tests, el servidor falso). */
  base: string;
  zona: string;
  /** La contraseña de la ZONA. */
  clave: string;
  /** Tope por operación. Subir y bajar una copia grande necesita minutos. */
  timeoutMs?: number;
}

/** Un segmento de ruta seguro para la URL (las nuestras ya lo son; esto es por si acaso). */
function rutaUrl(ruta: string): string {
  return ruta
    .split("/")
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

/** El nombre de la causa de un fallo de red, sin su mensaje (que podría llevar la URL). */
function causaDe(e: unknown): string {
  const c = (e as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (typeof c === "string") return c;
  return e instanceof Error ? e.name : "desconocida";
}

export function almacenBunny(cfg: ConfigAlmacen): AlmacenCopias {
  const timeoutMs = cfg.timeoutMs ?? 30 * 60 * 1000;
  const url = (ruta: string, dir = false) =>
    `${cfg.base.replace(/\/+$/, "")}/${encodeURIComponent(cfg.zona)}/${rutaUrl(ruta)}${dir ? "/" : ""}`;

  async function pedir(
    operacion: ErrorAlmacen["operacion"],
    ruta: string,
    peticion: () => Promise<Response>,
  ): Promise<Response> {
    try {
      return await peticion();
    } catch (e) {
      throw new ErrorAlmacen(operacion, ruta, null, causaDe(e));
    }
  }

  return {
    async listar(dir) {
      const res = await pedir("listar", dir, () =>
        fetch(url(dir, true), {
          headers: { AccessKey: cfg.clave, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        }),
      );
      if (res.status === 404) return [];
      if (!res.ok) throw new ErrorAlmacen("listar", dir, res.status);
      const cuerpo: unknown = await res.json();
      if (!Array.isArray(cuerpo))
        throw new ErrorAlmacen("listar", dir, res.status, "respuesta rara");
      const base = dir.replace(/\/+$/, "");
      return cuerpo.flatMap((o: unknown) => {
        const x = o as { ObjectName?: unknown; IsDirectory?: unknown; Length?: unknown };
        if (typeof x.ObjectName !== "string" || !x.ObjectName) return [];
        return [
          {
            nombre: base ? `${base}/${x.ObjectName}` : x.ObjectName,
            esDirectorio: x.IsDirectory === true,
            bytes: typeof x.Length === "number" ? x.Length : 0,
          },
        ];
      });
    },

    async subir(ruta, fichero, sha256) {
      const { size } = await stat(fichero);
      const res = await pedir("subir", ruta, () =>
        fetch(url(ruta), {
          method: "PUT",
          headers: {
            AccessKey: cfg.clave,
            "Content-Type": "application/octet-stream",
            "Content-Length": String(size),
            Checksum: sha256.toUpperCase(),
          },
          body: Readable.toWeb(createReadStream(fichero)) as ReadableStream<Uint8Array>,
          duplex: "half",
          signal: AbortSignal.timeout(timeoutMs),
        } as RequestInit),
      );
      // El cuerpo no se lee: Bunny no devuelve nada útil y así no puede acabar en un log.
      await res.body?.cancel();
      if (res.status !== 201 && res.status !== 200)
        throw new ErrorAlmacen("subir", ruta, res.status);
    },

    async bajar(ruta, destino) {
      const res = await pedir("bajar", ruta, () =>
        fetch(url(ruta), {
          headers: { AccessKey: cfg.clave },
          signal: AbortSignal.timeout(timeoutMs),
        }),
      );
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        throw new ErrorAlmacen("bajar", ruta, res.status);
      }
      const hash = createHash("sha256");
      const resumir = new Transform({
        transform(trozo: Buffer, _c, cb) {
          hash.update(trozo);
          cb(null, trozo);
        },
      });
      try {
        await pipeline(
          Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>),
          resumir,
          createWriteStream(destino, { mode: 0o600 }),
        );
      } catch (e) {
        throw new ErrorAlmacen("bajar", ruta, null, causaDe(e));
      }
      return hash.digest("hex");
    },

    async borrar(ruta) {
      const res = await pedir("borrar", ruta, () =>
        fetch(url(ruta), {
          method: "DELETE",
          headers: { AccessKey: cfg.clave },
          signal: AbortSignal.timeout(timeoutMs),
        }),
      );
      await res.body?.cancel();
      if (res.ok || res.status === 404) return;
      throw new ErrorAlmacen("borrar", ruta, res.status);
    },
  };
}

/** sha256 (hex, minúsculas) de un fichero local, leyéndolo por trozos. */
export async function sha256DeFichero(fichero: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(fichero), async function* (fuente) {
    for await (const trozo of fuente) hash.update(trozo as Buffer);
  });
  return hash.digest("hex");
}

/**
 * Todas las copias del destino: recorre `bd/` → años → meses → ficheros. Solo devuelve FICHEROS (los
 * nombres los filtra después quien los usa contra el patrón; aquí no se decide nada).
 */
export async function listarArbol(almacen: AlmacenCopias, dir: string): Promise<ObjetoAlmacen[]> {
  const fuera: ObjetoAlmacen[] = [];
  for (const o of await almacen.listar(dir)) {
    if (o.esDirectorio) fuera.push(...(await listarArbol(almacen, o.nombre)));
    else fuera.push(o);
  }
  return fuera;
}
