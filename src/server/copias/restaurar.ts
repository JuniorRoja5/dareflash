/**
 * RESTAURAR UNA COPIA (PBK): el camino entero de una emergencia, y el mismo que recorre cada semana la
 * prueba. Bajar de Bunny, descifrar, descomprimir y cargar en una base NUEVA.
 *
 *   1. Qué copia: la última, la más nueva de un día (`AAAA-MM-DD`) o un nombre exacto.
 *   2. ¿Cabe? La copia cifrada + la descifrada + lo que ocupará la base.
 *   3. Bajar y DESCIFRAR ENTERA a un temporal. Con la contraseña equivocada o el fichero alterado, gpg
 *      falla y aquí se PARA, antes de crear ninguna base: nunca una carga parcial (ver `cifrado`).
 *   4. La base de destino no puede existir (no se pisa nada), salvo la de la prueba, que tiene nombre
 *      fijo y se borra primero (la dejaría una prueba anterior que muriera de golpe). Y nunca puede ser
 *      la de la app.
 *   5. Crear la base, cargar, y COMPROBAR: cada tabla tiene las filas que tenía al volcar (el recuento
 *      que viaja dentro de la copia) y no sobra ni falta ninguna tabla. En la prueba, además, la tabla de
 *      migraciones tiene tantas como trae la imagen.
 *   6. Si algo falla después de crear la base, se BORRA: no queda una base a medias que alguien pueda
 *      tomar por buena. La de la prueba se borra SIEMPRE, salga bien o mal.
 *   7. En una restauración real, se da permiso sobre la base nueva al usuario de la app, para que
 *      cambiar a ella sea solo cambiar `DATABASE_URL` (ver la sección del README).
 */
import "server-only";

import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { createGunzip } from "node:zlib";

import { copiaDelDia, copiasOrdenadas, DIR_COPIAS, fechaDeCopia } from "@/lib/copias";
import { leerRecuento } from "@/lib/recuento-volcado";

import { listarArbol, type ObjetoAlmacen } from "./almacen";
import { exigirNombreBd, type Cargador, type SqlRoot } from "./bd";
import { descifrarFichero } from "./cifrado";
import { conReintentos, exigirEspacio, type EntornoCopias } from "./copia";
import { ErrorCopia } from "./errores";

/**
 * Las tablas que NO pueden faltar en una copia: donde está el dinero y la cola. Si una no está en el
 * recuento, la copia no se da por buena aunque todo lo demás case.
 */
export const TABLAS_CLAVE = [
  "User",
  "PointsLedger",
  "WalletLedger",
  "Withdrawal",
  "BoostLedger",
  "CreditoLedger",
  "Job",
  "_prisma_migrations",
] as const;

/** La cola de un flujo: guarda sus últimos bytes (donde va la línea del recuento) mientras pasa. */
const COLA_BYTES = 1024 * 1024;

export interface OpcionesRestaurar {
  /** `ultima`, `AAAA-MM-DD` o el nombre exacto de la copia en el destino. */
  copia: string;
  /** La base de destino (nueva). */
  bd: string;
  /** La base de la APP: nunca se restaura encima. */
  bdApp: string;
  /** Tamaño de la base de la app, para el cálculo de disco (la restaurada ocupará algo parecido). */
  tamanoEstimado: number;
  /** Prueba semanal: se comprueba también la tabla de migraciones, y la base se borra SIEMPRE al final. */
  prueba?: { migracionesEsperadas: number };
  /** Restauración real: a quién dar permisos sobre la base nueva (el usuario de la app). */
  concederA?: string;
}

export interface ResultadoRestaurar {
  copia: string;
  bd: string;
  tablas: number;
  filas: number;
  migraciones: number;
}

/** Elige la copia en el destino. Lanza `NO_HAY_COPIA` si no hay ninguna que case. */
export function elegirCopia(objetos: readonly ObjetoAlmacen[], pedida: string): ObjetoAlmacen {
  const nombres = objetos.map((o) => o.nombre);
  let elegida: string | null;
  if (pedida === "ultima") {
    elegida = copiasOrdenadas(nombres)[0]?.nombre ?? null;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(pedida)) {
    elegida = copiaDelDia(nombres, pedida);
  } else {
    elegida = fechaDeCopia(pedida) && nombres.includes(pedida) ? pedida : null;
  }
  const objeto = elegida ? objetos.find((o) => o.nombre === elegida) : undefined;
  if (!objeto) {
    throw new ErrorCopia(
      "NO_HAY_COPIA",
      pedida === "ultima"
        ? "No hay ninguna copia en el destino."
        : `No hay ninguna copia para «${pedida}» en el destino.`,
    );
  }
  return objeto;
}

async function existeBd(sql: SqlRoot, bd: string): Promise<boolean> {
  const filas = await sql.filas<{ n: unknown }>(
    `SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name = '${exigirNombreBd(bd)}'`,
  );
  return Number(filas[0]?.n ?? 0) > 0;
}

export async function restaurarCopia(
  e: EntornoCopias & { sql: SqlRoot; cargar: Cargador },
  o: OpcionesRestaurar,
): Promise<ResultadoRestaurar> {
  const bd = exigirNombreBd(o.bd);
  if (bd === o.bdApp) {
    throw new ErrorCopia(
      "BD_EXISTE",
      `No se restaura encima de la base de la app («${bd}»). Elige un nombre nuevo.`,
    );
  }

  // 1. Qué copia.
  const objetos = await conReintentos(e, "listar las copias", () =>
    listarArbol(e.almacen, DIR_COPIAS),
  );
  const copia = elegirCopia(objetos, o.copia);
  e.log(`[copias] restaurando ${copia.nombre} en la base «${bd}»`);

  // 2. ¿Cabe?
  await exigirEspacio(e, copia.bytes * 2 + o.tamanoEstimado, "restaurar");

  const dir = await mkdtemp(path.join(e.dirTrabajo, "restaurar-"));
  let creada = false;
  try {
    // 3. Bajar y descifrar ENTERA. Si falla aquí, no se ha tocado ninguna base.
    const cifrado = path.join(dir, "copia.sql.gz.gpg");
    const plano = path.join(dir, "copia.sql.gz");
    await conReintentos(e, "bajar la copia", () => e.almacen.bajar(copia.nombre, cifrado));
    await descifrarFichero(e.procesos, dir, e.clave, cifrado, plano);
    await rm(cifrado, { force: true });

    // 4. La base de destino.
    if (o.prueba) {
      await e.sql.ejecutar(`DROP DATABASE IF EXISTS \`${bd}\``);
    } else if (await existeBd(e.sql, bd)) {
      throw new ErrorCopia(
        "BD_EXISTE",
        `La base «${bd}» ya existe. No se pisa: elige otro nombre o bórrala tú si sabes que sobra.`,
      );
    }

    // 5. Crear, cargar y comprobar.
    await e.sql.ejecutar(
      `CREATE DATABASE \`${bd}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    creada = true;
    let cola = Buffer.alloc(0);
    const guardarCola = new Transform({
      transform(trozo: Buffer, _c, cb) {
        cola = Buffer.concat([cola, trozo]);
        if (cola.length > COLA_BYTES) cola = cola.subarray(cola.length - COLA_BYTES);
        cb(null, trozo);
      },
    });
    const sql = createReadStream(plano).pipe(createGunzip()).pipe(guardarCola);
    await e.cargar(bd, sql);
    await rm(plano, { force: true });

    const recuento = leerRecuento(cola.toString("utf8"));
    if (!recuento) {
      throw new ErrorCopia(
        "RECUENTO",
        "La copia no lleva su recuento de filas: no se puede comprobar que esté entera.",
      );
    }
    const resultado = await comprobarCarga(e.sql, bd, recuento.tablas, o.prueba);

    // 7. Restauración real: permisos para la app sobre la base nueva.
    if (!o.prueba && o.concederA) {
      await e.sql.ejecutar(
        `GRANT ALL PRIVILEGES ON \`${bd}\`.* TO '${o.concederA.replaceAll("'", "''")}'@'%'`,
      );
    }
    return { copia: copia.nombre, bd, ...resultado };
  } catch (err) {
    // 6. Nada a medias.
    if (creada && !o.prueba)
      await e.sql.ejecutar(`DROP DATABASE IF EXISTS \`${bd}\``).catch(() => {});
    throw err instanceof ErrorCopia
      ? err
      : new ErrorCopia(
          "CARGA",
          `la restauración falló: ${err instanceof Error ? err.message : "?"}`,
        );
  } finally {
    // La de la PRUEBA, siempre. Va en el `finally` para que ningún camino se la salte.
    if (o.prueba) await e.sql.ejecutar(`DROP DATABASE IF EXISTS \`${bd}\``).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Lo cargado frente al recuento: las mismas tablas (ni una más ni una menos), cada una con sus filas, y
 * las tablas clave presentes. En la prueba, la tabla de migraciones con tantas como trae la imagen.
 */
async function comprobarCarga(
  sql: SqlRoot,
  bd: string,
  esperado: Record<string, number>,
  prueba: OpcionesRestaurar["prueba"],
): Promise<{ tablas: number; filas: number; migraciones: number }> {
  const faltanClave = TABLAS_CLAVE.filter((t) => !(t in esperado));
  if (faltanClave.length > 0) {
    throw new ErrorCopia(
      "RECUENTO",
      `A la copia le faltan tablas clave: ${faltanClave.join(", ")}.`,
    );
  }
  const cargadas = (
    await sql.filas<{ nombre: string }>(
      `SELECT table_name AS nombre FROM information_schema.tables WHERE table_schema = '${bd}' ` +
        "AND table_type = 'BASE TABLE'",
    )
  ).map((f) => f.nombre);
  const sobran = cargadas.filter((t) => !(t in esperado));
  const faltan = Object.keys(esperado).filter((t) => !cargadas.includes(t));
  if (sobran.length > 0 || faltan.length > 0) {
    throw new ErrorCopia(
      "RECUENTO",
      `Las tablas cargadas no son las del volcado (faltan: ${faltan.join(", ") || "ninguna"}; ` +
        `sobran: ${sobran.join(", ") || "ninguna"}).`,
    );
  }
  const distintas: string[] = [];
  let filas = 0;
  for (const [tabla, n] of Object.entries(esperado)) {
    const [f] = await sql.filas<{ n: unknown }>(
      `SELECT COUNT(*) AS n FROM \`${bd}\`.\`${tabla.replaceAll("`", "``")}\``,
    );
    const hay = Number(f?.n ?? -1);
    filas += hay;
    if (hay !== n) distintas.push(`${tabla} (${hay} cargadas, ${n} al volcar)`);
  }
  if (distintas.length > 0) {
    throw new ErrorCopia("RECUENTO", `Faltan o sobran filas: ${distintas.join("; ")}.`);
  }
  const [m] = await sql.filas<{ n: unknown }>(
    `SELECT COUNT(DISTINCT migration_name) AS n FROM \`${bd}\`.\`_prisma_migrations\` ` +
      "WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
  );
  const migraciones = Number(m?.n ?? 0);
  if (prueba && migraciones !== prueba.migracionesEsperadas) {
    throw new ErrorCopia(
      "MIGRACIONES",
      `La copia tiene ${migraciones} migraciones aplicadas y la imagen trae ${prueba.migracionesEsperadas}.`,
    );
  }
  return { tablas: Object.keys(esperado).length, filas, migraciones };
}
