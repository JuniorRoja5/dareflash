/**
 * LA COPIA DIARIA DE LA BASE DE DATOS (PBK), de principio a fin:
 *
 *   1. ¿CABE? Mira el disco libre ANTES de empezar. Si no cabe, no empieza (y quien llama avisa).
 *   2. VOLCADO → RECUENTO → GZIP → GPG → fichero, todo por tuberías. El volcado EN CLARO no toca el disco
 *      nunca: lo único que se escribe es el fichero ya cifrado, en un directorio temporal 0700 que se
 *      borra en TODOS los caminos (`finally`).
 *   3. Un volcado que falla a medias (código ≠ 0, o sin su última línea) no se sube: se descarta entero.
 *   4. SUBIDA con su sha256 en la cabecera `Checksum` (Bunny rechaza lo que no casa), con reintentos y
 *      espera. Si Bunny sigue caído, se borra lo que pudiera haber quedado en el destino y se da por
 *      fallida: nunca un fichero a medias que cuente como copia.
 *   5. VERIFICACIÓN: se vuelve a BAJAR y se compara el sha256 con el local. Si no casa, se borra del
 *      destino y se da por fallida.
 *   6. PODA, y solo ahora, con la copia de hoy confirmada (ver `aPodar`).
 *
 * Lanza `ErrorCopia` con su tipo; el aviso lo manda quien llama (`scripts/copias.ts`).
 */
import "server-only";

import { mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { createGzip } from "node:zlib";

import { COPIAS_MARGEN_DISCO_BYTES, COPIAS_PRUEBAS_CONSERVADAS } from "@/config/constants";
import { aPodar, DIR_COPIAS, DIR_PRUEBAS, nombreCopia, pruebasAPodar } from "@/lib/copias";
import { ContadorVolcado, lineaRecuento, type Recuento } from "@/lib/recuento-volcado";

import { listarArbol, sha256DeFichero, type AlmacenCopias } from "./almacen";
import type { Volcador } from "./bd";
import { cifrarFlujo } from "./cifrado";
import { ErrorCopia } from "./errores";
import type { OpcionesProcesos } from "./procesos";

/** Lo que necesitan la copia y la restauración (inyectado: en los tests, dobles y un Bunny falso). */
export interface EntornoCopias {
  almacen: AlmacenCopias;
  /** `COPIAS_CLAVE`. */
  clave: string;
  procesos: OpcionesProcesos;
  /** Donde van los temporales (en el contenedor, `/tmp`). */
  dirTrabajo: string;
  /** Bytes libres en `dir`. */
  espacioLibre(dir: string): Promise<number>;
  esperar(ms: number): Promise<void>;
  /** Las esperas entre reintentos de cada llamada a Bunny (su longitud = nº de reintentos). */
  esperasReintento: readonly number[];
  log(m: string): void;
}

export interface ResultadoCopia {
  nombre: string;
  bytes: number;
  sha256: string;
  recuento: Recuento;
  podadas: string[];
}

/** Bytes en un formato que se lee: «1,4 GB». */
export function tamanoLegible(bytes: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i === 0 ? 0 : 1).replace(".", ",")} ${u[i]}`;
}

/** Una llamada a Bunny con reintentos: el primer intento y uno más por cada espera. */
export async function conReintentos<T>(
  e: Pick<EntornoCopias, "esperar" | "esperasReintento" | "log">,
  que: string,
  fn: () => Promise<T>,
): Promise<T> {
  for (let intento = 0; ; intento++) {
    try {
      return await fn();
    } catch (err) {
      const espera = e.esperasReintento[intento];
      if (espera === undefined) throw err;
      e.log(
        `[copias] ${que}: falló (${err instanceof Error ? err.message : "?"}); reintento en ${Math.round(espera / 1000)} s`,
      );
      await e.esperar(espera);
    }
  }
}

/** ¿Cabe? Lanza `DISCO` si no. */
export async function exigirEspacio(
  e: Pick<EntornoCopias, "espacioLibre" | "dirTrabajo">,
  necesario: number,
  que: string,
): Promise<void> {
  const libre = await e.espacioLibre(e.dirTrabajo);
  const exigido = necesario + COPIAS_MARGEN_DISCO_BYTES;
  if (libre < exigido) {
    throw new ErrorCopia(
      "DISCO",
      `No hay disco para ${que}: libres ${tamanoLegible(libre)}, hacen falta ${tamanoLegible(exigido)} ` +
        `(incluido un margen de ${tamanoLegible(COPIAS_MARGEN_DISCO_BYTES)}). No se ha empezado.`,
    );
  }
}

export async function hacerCopia(
  e: EntornoCopias & { volcar: Volcador; tamanoBd(): Promise<number> },
  ahora: Date,
): Promise<ResultadoCopia> {
  const nombre = nombreCopia(ahora);

  // 1. ¿Cabe? El volcado comprimido ocupa bastante menos que la base; la base entera es una cota segura.
  await exigirEspacio(e, await e.tamanoBd(), "la copia");

  const dir = await mkdtemp(path.join(e.dirTrabajo, "copia-"));
  try {
    const cifrado = path.join(dir, "copia.sql.gz.gpg");

    // 2 y 3. Volcado → recuento → gzip → gpg. El recuento va AL FINAL del volcado, dentro de lo cifrado,
    // y solo si el volcado terminó (vio su última línea).
    const contador = new ContadorVolcado();
    const recuento = await e.volcar(async (volcado) => {
      const contar = new Transform({
        transform(trozo: Buffer, _c, cb) {
          contador.empujar(trozo);
          cb(null, trozo);
        },
        flush(cb) {
          const r = contador.resultado();
          if (r.completo) this.push(lineaRecuento(r.recuento));
          cb();
        },
      });
      const fuente = volcado.salida.pipe(contar).pipe(createGzip({ level: 6 }));
      volcado.salida.on("error", (err) => fuente.destroy(err));
      contar.on("error", (err) => fuente.destroy(err));
      const [cifrar, volcar] = await Promise.allSettled([
        // Si el cifrado se cae, el volcado se queda escribiendo en una tubería que ya nadie lee: se corta.
        cifrarFlujo(e.procesos, dir, e.clave, fuente, cifrado).catch((err: unknown) => {
          volcado.cancelar();
          throw err;
        }),
        volcado.terminado,
      ]);
      // Primero el cifrado: si cae, el volcado muere porque se corta aquí, y la causa es el cifrado.
      if (cifrar.status === "rejected") {
        throw cifrar.reason instanceof ErrorCopia
          ? cifrar.reason
          : new ErrorCopia("CIFRADO", "no se pudo cifrar el volcado. No se sube nada.");
      }
      if (volcar.status === "rejected") {
        throw volcar.reason instanceof ErrorCopia
          ? new ErrorCopia("VOLCADO", `${volcar.reason.message}. No se sube nada.`)
          : new ErrorCopia("VOLCADO", "el volcado falló. No se sube nada.");
      }
      const r = contador.resultado();
      if (!r.completo) {
        throw new ErrorCopia(
          "VOLCADO",
          "el volcado se cortó antes de su última línea («-- Dump completed»). No se sube nada.",
        );
      }
      return r.recuento;
    });

    const { size: bytes } = await stat(cifrado);
    const sha256 = await sha256DeFichero(cifrado);

    // 4. Subida, con reintentos. Si no hay manera, fuera lo que pudiera haber quedado.
    try {
      await conReintentos(e, "subir la copia", () => e.almacen.subir(nombre, cifrado, sha256));
    } catch (err) {
      await e.almacen.borrar(nombre).catch(() => {});
      throw new ErrorCopia(
        "SUBIDA",
        `no se pudo subir la copia a Bunny Storage tras ${e.esperasReintento.length + 1} intentos ` +
          `(${err instanceof Error ? err.message : "?"}). No cuenta como copia.`,
      );
    }

    // 5. Verificación: bajarla otra vez y comparar.
    const bajada = path.join(dir, "verificacion.gpg");
    let remoto: string;
    try {
      remoto = await conReintentos(e, "bajar la copia para verificarla", () =>
        e.almacen.bajar(nombre, bajada),
      );
    } catch (err) {
      await e.almacen.borrar(nombre).catch(() => {});
      throw new ErrorCopia(
        "VERIFICACION",
        `la copia se subió pero no se pudo volver a bajar para verificarla ` +
          `(${err instanceof Error ? err.message : "?"}). Se ha borrado del destino.`,
      );
    }
    await rm(bajada, { force: true });
    if (remoto !== sha256) {
      await conReintentos(e, "borrar la copia que no casa", () => e.almacen.borrar(nombre)).catch(
        () => {},
      );
      throw new ErrorCopia(
        "VERIFICACION",
        `la copia bajada de Bunny Storage no es la que se subió (sha256 distinto). Se ha borrado del destino.`,
      );
    }

    // 6. Poda, con la copia de hoy confirmada. Un fallo aquí NO tumba la copia (ya está hecha y
    // verificada): se apunta y se sigue; la próxima ejecución vuelve a podar.
    const podadas = await podar(e, nombre);
    return { nombre, bytes, sha256, recuento, podadas };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** La poda de copias y de resultados de prueba. `confirmada` = la copia de hoy, ya verificada. */
export async function podar(
  e: Pick<EntornoCopias, "almacen" | "esperar" | "esperasReintento" | "log">,
  confirmada: string | null,
): Promise<string[]> {
  const borradas: string[] = [];
  try {
    const copias = (
      await conReintentos(e, "listar las copias", () => listarArbol(e.almacen, DIR_COPIAS))
    ).map((o) => o.nombre);
    const pruebas = (
      await conReintentos(e, "listar las pruebas", () => e.almacen.listar(DIR_PRUEBAS))
    ).map((o) => o.nombre);
    for (const n of [
      ...aPodar(copias, confirmada),
      ...pruebasAPodar(pruebas, COPIAS_PRUEBAS_CONSERVADAS),
    ]) {
      await conReintentos(e, `borrar ${n}`, () => e.almacen.borrar(n));
      borradas.push(n);
    }
  } catch (err) {
    e.log(
      `[copias] la poda no terminó (${err instanceof Error ? err.message : "?"}); se reintenta mañana.`,
    );
  }
  return borradas;
}
