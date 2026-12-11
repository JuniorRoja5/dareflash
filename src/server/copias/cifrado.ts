/**
 * EL CIFRADO DE LAS COPIAS: `gpg --symmetric` con UNA contraseña (PBK).
 *
 * ┌─ POR QUÉ GPG Y NO OTRA COSA ───────────────────────────────────────────────────────────────────────┐
 * │ - AUTENTICADO: el paquete cifrado lleva su código de integridad (MDC, OpenPGP). Con la contraseña  │
 * │   equivocada falla ANTES de dar un solo byte («Bad session key»); con el fichero alterado falla al │
 * │   terminar («encrypted message has been manipulated») con código 2. OJO a lo segundo: gpg ya ha    │
 * │   escrito lo descifrado cuando se da cuenta, así que NUNCA se carga lo que sale de gpg en marcha:  │
 * │   se descifra entero a un temporal y solo se usa si gpg sale con 0 (ver `descifrarFichero`).       │
 * │ - DERIVACIÓN DE CLAVE: S2K iterado y con sal (SHA-512, el máximo de iteraciones, 65 011 712). Con  │
 * │   una contraseña de 160 bits aleatorios la fuerza bruta ya es imposible; el S2K máximo es margen.  │
 * │ - LA CONTRASEÑA NO SALE EN `ps`: va por la ENTRADA ESTÁNDAR (`--passphrase-fd 0`, primera línea),  │
 * │   y los datos detrás. Ni en la línea de órdenes ni en un fichero.                                   │
 * │ - ESTÁ EN TODAS PARTES: Debian lo trae (también la imagen), y para abrir una copia a mano basta un  │
 * │   `gpg --decrypt` en cualquier ordenador, sin instalar nada nuestro.                                │
 * │ - `age`, que sería la otra opción natural, solo acepta la frase de paso desde una TERMINAL: no se   │
 * │   le puede dar por variable ni por descriptor, que es lo que pide un proceso sin nadie delante.     │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Sin compresión dentro de gpg (`--compress-algo none`): lo que llega ya va comprimido con gzip.
 *
 * Cada operación usa su propio directorio de gpg (temporal, 0700) y lo borra al terminar, también si
 * falla: no se escribe nada en el `~/.gnupg` del contenedor ni queda un agente con la contraseña en la
 * caché (`--no-symkey-cache`).
 */
import "server-only";

import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { ErrorCopia } from "./errores";
import { esperarProceso, lanzar, matar, type OpcionesProcesos } from "./procesos";

/**
 * Una ruta como la quiere el proceso. En Linux, tal cual. En Windows (solo los tests, con el gpg de Git)
 * en la forma de MSYS (`/c/Users/…`): ese gpg toma `C:\…` y también `C:/…` por rutas RELATIVAS.
 */
export function rutaProceso(p: string): string {
  if (process.platform !== "win32") return p;
  return p
    .replaceAll("\\", "/")
    .replace(/^([A-Za-z]):\//, (_, d: string) => `/${d.toLowerCase()}/`);
}

const COMUNES = [
  "--batch",
  "--yes",
  "--quiet",
  "--no-symkey-cache",
  "--pinentry-mode",
  "loopback",
  "--passphrase-fd",
  "0",
];

async function conHomedir<T>(
  op: OpcionesProcesos,
  dirTrabajo: string,
  fn: (homedir: string) => Promise<T>,
): Promise<T> {
  const homedir = await mkdtemp(path.join(dirTrabajo, "gpg-"));
  try {
    return await fn(rutaProceso(homedir));
  } finally {
    // Parar el agente que gpg arranca para este directorio, y borrarlo. Sin `gpgconf` (no debería
    // faltar), el agente muere solo al perder su directorio.
    await new Promise<void>((r) => {
      const p = lanzar(
        { prioridad: [] },
        `${op.gpg}conf`,
        ["--homedir", rutaProceso(homedir), "--kill", "all"],
        ["ignore", "ignore", "ignore"],
      );
      p.on("error", () => r());
      p.on("close", () => r());
    });
    await rm(homedir, { recursive: true, force: true });
  }
}

/**
 * Cifra lo que sale de `fuente` (ya comprimido) en el fichero `salida`, y espera a que gpg termine. Si
 * `fuente` falla, gpg se mata y el error sube; el fichero a medias lo borra quien llama (vive en su
 * directorio temporal).
 */
export async function cifrarFlujo(
  op: OpcionesProcesos,
  dirTrabajo: string,
  clave: string,
  fuente: Readable,
  salida: string,
): Promise<void> {
  await conHomedir(op, dirTrabajo, async (homedir) => {
    const proc = lanzar(
      op,
      op.gpg,
      [
        "--homedir",
        homedir,
        ...COMUNES,
        "--symmetric",
        "--cipher-algo",
        "AES256",
        "--s2k-mode",
        "3",
        "--s2k-digest-algo",
        "SHA512",
        "--s2k-count",
        "65011712",
        "--compress-algo",
        "none",
        "--output",
        rutaProceso(salida),
      ],
      ["pipe", "ignore", "pipe"],
    );
    const fin = esperarProceso(proc, "CIFRADO", "gpg (cifrar)", [clave]);
    try {
      proc.stdin!.write(`${clave}\n`);
      await pipeline(fuente, proc.stdin!);
    } catch (e) {
      matar(proc);
      await fin.catch(() => {});
      throw e;
    }
    await fin;
  });
}

/**
 * Descifra el fichero `entrada` en `salida`, ENTERO, y solo da por bueno el resultado si gpg sale con 0.
 * Si no, borra `salida` y lanza un error que dice QUÉ pasó: contraseña equivocada, fichero alterado, u
 * otra cosa. Nunca deja un descifrado a medias a la vista de quien llama.
 */
export async function descifrarFichero(
  op: OpcionesProcesos,
  dirTrabajo: string,
  clave: string,
  entrada: string,
  salida: string,
): Promise<void> {
  await conHomedir(op, dirTrabajo, async (homedir) => {
    const proc = lanzar(
      op,
      op.gpg,
      [
        "--homedir",
        homedir,
        ...COMUNES,
        "--output",
        rutaProceso(salida),
        "--decrypt",
        rutaProceso(entrada),
      ],
      ["pipe", "ignore", "pipe"],
    );
    proc.stdin!.on("error", () => {}); // si gpg muere antes de leerla, el EPIPE no es el error que importa
    proc.stdin!.end(`${clave}\n`);
    try {
      await esperarProceso(proc, "DESCIFRADO", "gpg (descifrar)", [clave]);
    } catch (e) {
      await rm(salida, { force: true });
      const texto = e instanceof Error ? e.message : "";
      if (/bad session key|bad passphrase|wrong passphrase/i.test(texto)) {
        throw new ErrorCopia(
          "DESCIFRADO_CLAVE",
          "No se puede abrir la copia: la contraseña (COPIAS_CLAVE) no es la de esta copia. No se ha cargado nada.",
        );
      }
      if (/manipulated|integrity|mdc|invalid packet|crc error|unexpected end/i.test(texto)) {
        throw new ErrorCopia(
          "DESCIFRADO_ALTERADO",
          "La copia está alterada o incompleta (su código de integridad no casa). No se ha cargado nada.",
        );
      }
      throw new ErrorCopia("DESCIFRADO", `${texto} No se ha cargado nada.`);
    }
  });
}
