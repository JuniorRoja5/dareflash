/**
 * ROTAR `PAGOS_SECRET` (PRS): recifra con la clave ACTUAL todo lo que solo abre la ANTERIOR. El trabajo
 * y el censo de lo que se recifra están en `src/server/services/rotacion-pagos.ts`; el procedimiento
 * entero, paso a paso, en el README («Rotar PAGOS_SECRET»).
 *
 * Se ejecuta EN EL CONTENEDOR DEL WORKER (tiene el código, tsx y el `.env` del servidor):
 *   docker compose -f docker-compose.prod.yml exec -T worker \
 *     node --conditions=react-server --import tsx scripts/rotar-pagos-secret.ts --simular
 *
 *   (sin opción)  recifra de verdad, por lotes, y deja UN AuditLog con los contadores;
 *   --simular     no escribe nada: cuenta lo que recifraría;
 *   --comprobar   cuenta lo que aún solo abre la clave anterior. Sale con 1 si no es 0: hasta que dé 0,
 *                 no se quita `PAGOS_SECRET_ANTERIOR`.
 *
 * Interrumpido, se vuelve a lanzar: lo ya rotado se reconoce solo y no se toca. Solo escribe en la
 * salida la tabla, el id de una fila ilegible y los contadores: nunca un dato.
 */
import "dotenv/config";

import { env, EnvValidationError } from "@/config/env";
import { prisma } from "@/server/db/client";
import { sanearError } from "@/server/observability/sanitize-error";
import {
  type ModoRotacion,
  quedanConAnterior,
  rotarPagosSecret,
  TABLAS_ROTADAS,
} from "@/server/services/rotacion-pagos";

/** Un error nuestro, con un mensaje escrito aquí (sin datos): se enseña entero. */
class ErrorDeUso extends Error {}

function modoDe(args: string[]): ModoRotacion {
  const conocidas = new Set(["--simular", "--comprobar"]);
  const raras = args.filter((a) => !conocidas.has(a));
  if (raras.length > 0) throw new ErrorDeUso(`opción desconocida: ${raras.join(" ")}`);
  if (args.includes("--simular") && args.includes("--comprobar")) {
    throw new ErrorDeUso("--simular y --comprobar no van juntas");
  }
  if (args.includes("--comprobar")) return "COMPROBAR";
  return args.includes("--simular") ? "SIMULAR" : "REAL";
}

async function main(): Promise<number> {
  const modo = modoDe(process.argv.slice(2));
  // Leer `env` valida la configuración entera (las reglas de la rotación incluidas): una a medias
  // para aquí, con el nombre de la variable.
  if (!env.PAGOS_SECRET) throw new ErrorDeUso("falta PAGOS_SECRET");
  if (!env.PAGOS_SECRET_ANTERIOR) {
    console.warn(
      "[rotar-pagos-secret] PAGOS_SECRET_ANTERIOR no está puesta: lo que no abra la clave actual " +
        "contará como ilegible.",
    );
  }
  console.log(`[rotar-pagos-secret] modo=${modo}`);
  const r = await rotarPagosSecret(prisma, { modo, log: (l) => console.log(l) });
  const quedan = quedanConAnterior(r);
  const ilegibles = TABLAS_ROTADAS.reduce((s, t) => s + r[t].ilegibles, 0);
  if (modo === "COMPROBAR") {
    console.log(`[rotar-pagos-secret] con la clave anterior: ${quedan}. Ilegibles: ${ilegibles}.`);
    return quedan === 0 ? 0 : 1;
  }
  console.log(`[rotar-pagos-secret] hecho. Ilegibles: ${ilegibles}.`);
  return 0;
}

main()
  .then(async (codigo) => {
    await prisma.$disconnect();
    process.exit(codigo);
  })
  .catch(async (e) => {
    // Los nuestros y los de configuración (nombran variables, nunca valores), enteros; cualquier otro,
    // solo su CLASE (ver `sanearError`): el mensaje de un fallo de la BD puede llevar la URL.
    const mensaje =
      e instanceof ErrorDeUso || e instanceof EnvValidationError ? e.message : sanearError(e);
    console.error("[rotar-pagos-secret] error:", mensaje);
    // Dentro de una promesa: con la configuración inválida, tocar `prisma` vuelve a validar `env` y
    // lanza AL ACCEDER, antes de que exista una promesa a la que ponerle `.catch`.
    await Promise.resolve()
      .then(() => prisma.$disconnect())
      .catch(() => {});
    process.exit(2);
  });
