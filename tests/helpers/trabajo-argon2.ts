/**
 * EL TRABAJO CARO DE CADA CAMINO, CONTADO (revisión de la PQA-2). Sin cronómetro.
 *
 * Que un correo existente y uno nuevo no se distingan por lo que tarda el alta depende de una sola
 * cosa: que los dos caminos hagan EXACTAMENTE el mismo trabajo caro, un argon2 con los mismos parámetros
 * de coste. Antes se medía el tiempo (medianas de pares, contra la mitad de un hash), y eso medía
 * también lo que hacía la máquina: con carga en el MariaDB o en la máquina virtual, el argon2 pasaba de
 * ~80 ms a ~500 en unas muestras y no en otras, y el test caía con el código sano (reproducido: 1 de
 * cada 4-6 pasadas con escrituras en ráfaga en el mismo servidor). Contar no depende de la carga.
 *
 * Cómo: cada fichero espía `argon2.hash` (su `vi.mock("argon2")` apunta los parámetros de cada llamada
 * en una lista y llama al real), y esto corre un camino y luego el otro y devuelve lo que hizo cada uno.
 * Se cuenta en `argon2`, no en `hashPassword`: así también se vería un hash que se saltara la función
 * (con otros parámetros, o ninguno).
 *
 * La diferencia de trabajo de BASE DE DATOS entre los dos caminos sigue siendo el riesgo residual
 * aceptado (analista, 19 nov 2026; ver CLAUDE.md): esto iguala el argon2, que es lo que domina.
 */
import { expect } from "vitest";

import { ARGON2_PARAMS } from "@/server/auth/password";

/** Los parámetros con los que se llamó a `argon2.hash`, tal cual. */
export type HashApuntado = Readonly<Record<string, unknown>>;

export interface HashesPorCamino {
  existente: HashApuntado[];
  nuevo: HashApuntado[];
}

/**
 * Corre el camino del correo EXISTENTE y después el del NUEVO, y devuelve los argon2 que hizo cada uno.
 * `apuntados` es la lista que llena el espía del fichero: se mira lo que crece durante cada llamada.
 */
export async function hashesDeCadaCamino(
  apuntados: readonly HashApuntado[],
  caminos: { existente: () => Promise<unknown>; nuevo: () => Promise<unknown> },
): Promise<HashesPorCamino> {
  const durante = async (camino: () => Promise<unknown>) => {
    const desde = apuntados.length;
    await camino();
    return apuntados.slice(desde);
  };
  const existente = await durante(caminos.existente);
  const nuevo = await durante(caminos.nuevo);
  return { existente, nuevo };
}

/** Lo que fija el COSTE de un argon2 (la sal y el resto no lo cambian). */
const coste = (p: HashApuntado) => ({
  type: p["type"],
  memoryCost: p["memoryCost"],
  timeCost: p["timeCost"],
  parallelism: p["parallelism"],
});

/**
 * La regla: cada camino hace EXACTAMENTE UN argon2, y con los parámetros de coste de producción
 * (`ARGON2_PARAMS`), así que los dos el mismo. Cero en uno de ellos es el oráculo; dos, o uno más
 * barato, también separa los caminos.
 */
export function exigirMismoTrabajoCaro(r: HashesPorCamino): void {
  const esperado = [coste(ARGON2_PARAMS)];
  expect(r.existente.map(coste), "argon2 del camino del correo EXISTENTE").toEqual(esperado);
  expect(r.nuevo.map(coste), "argon2 del camino del correo NUEVO").toEqual(esperado);
}
