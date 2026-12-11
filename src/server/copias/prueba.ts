/**
 * LA PRUEBA SEMANAL DE RESTAURACIÓN (PBK): restaura la copia de ESA NOCHE en la base desechable
 * (`<base>` + `COPIAS_SUFIJO_BD_PRUEBA`) con `restaurarCopia`, que comprueba filas y migraciones y la borra siempre, y
 * deja el RESULTADO en el destino (`pruebas/prueba-<fecha>-ok|fallo.json`).
 *
 * El resultado va al DESTINO, no a un log ni a la base: es lo que mira el aviso del worker («la última
 * prueba buena es de hace menos de 8 días»). Así, si el programador deja de correr, no hay resultado
 * nuevo y el aviso salta igual.
 */
import "server-only";

import { writeFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

import { COPIAS_SUFIJO_BD_PRUEBA } from "@/config/constants";
import { diaUtc, nombrePrueba } from "@/lib/copias";

import { sha256DeFichero } from "./almacen";
import type { Cargador, SqlRoot } from "./bd";
import { conReintentos, type EntornoCopias } from "./copia";
import { ErrorCopia } from "./errores";
import { restaurarCopia, type ResultadoRestaurar } from "./restaurar";

/** Sube el resultado de la prueba. Pequeño y sin secretos: qué copia, si salió bien, y las cifras. */
async function subirResultado(
  e: EntornoCopias,
  ahora: Date,
  ok: boolean,
  datos: Record<string, unknown>,
): Promise<void> {
  const dir = await mkdtemp(path.join(e.dirTrabajo, "prueba-"));
  try {
    const fichero = path.join(dir, "resultado.json");
    await writeFile(fichero, JSON.stringify({ ok, fecha: ahora.toISOString(), ...datos }), {
      mode: 0o600,
    });
    const sha = await sha256DeFichero(fichero);
    const nombre = nombrePrueba(ahora, ok);
    await conReintentos(e, "subir el resultado de la prueba", () =>
      e.almacen.subir(nombre, fichero, sha),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function probarRestauracion(
  e: EntornoCopias & {
    sql: SqlRoot;
    cargar: Cargador;
    bdApp: string;
    tamanoBd(): Promise<number>;
    migracionesEsperadas: number;
  },
  ahora: Date,
): Promise<ResultadoRestaurar> {
  let resultado: ResultadoRestaurar;
  try {
    resultado = await restaurarCopia(e, {
      copia: diaUtc(ahora), // la copia de ESA noche
      bd: `${e.bdApp}${COPIAS_SUFIJO_BD_PRUEBA}`,
      bdApp: e.bdApp,
      tamanoEstimado: await e.tamanoBd(),
      prueba: { migracionesEsperadas: e.migracionesEsperadas },
    });
  } catch (err) {
    const tipo = err instanceof ErrorCopia ? err.tipo : "CARGA";
    // El fallo también se deja en el destino (no cuenta como prueba buena; sirve para saber qué pasó).
    await subirResultado(e, ahora, false, { tipo }).catch(() => {});
    throw err;
  }
  try {
    await subirResultado(e, ahora, true, { ...resultado });
  } catch (err) {
    throw new ErrorCopia(
      "RESULTADO",
      `La restauración de prueba salió BIEN, pero no se pudo dejar el resultado en Bunny Storage ` +
        `(${err instanceof Error ? err.message : "?"}). El aviso del worker no la verá.`,
    );
  }
  return resultado;
}
