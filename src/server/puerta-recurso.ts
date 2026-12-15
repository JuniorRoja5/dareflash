/**
 * LA PUERTA DE LOS RECURSOS DEL ARMAZÓN (PQA) — server-only.
 *
 * Un perfil que no existe, borrado o SUSPENDIDO respondía **200** con la página de «no existe» pintada
 * dentro. La página llama bien a `notFound()`; el fallo es de STREAMING: el `loading.tsx` del armazón
 * `(shell)` envuelve todas sus páginas en un Suspense, así que la respuesta sale con su estado (200)
 * ANTES de que la página llegue a decidir. Lo dicen las guías de Next (`file-conventions/loading.md`,
 * «Status codes»), y se midió: con ese `loading.tsx` quitado, 404; con un `layout` anidado que
 * comprueba, 200 igual (también queda por debajo del Suspense). Lo mismo con los retos: uno que no
 * existe u oculto (borrador, borrado o con el borrado programado) daba 200, y `/retos/<código>` sin
 * slug daba 200 en vez del 308 a su URL con slug (punto 6).
 *
 * Por eso la comprobación vive en el LAYOUT del armazón, que está POR ENCIMA de ese Suspense: ahí
 * `notFound()` todavía puede poner el estado. Solo se consulta en las rutas afectadas (se reconocen por
 * `x-df-ruta`, la ruta sin idioma que pone el proxy), y la consulta se COMPARTE con la página con
 * `cache()` de React (memoria por petición): la puerta no añade ninguna. La página sigue comprobando lo
 * mismo; si la puerta faltara, el contenido seguiría siendo correcto y solo volvería el 200.
 */
import "server-only";

import { notFound } from "next/navigation";
import { cache } from "react";

import { rutaDeLaPeticion } from "./formato-peticion";
import { redirigirPermanente } from "./redirigir";

/** El handle más largo que se consulta: el mismo tope que valida la página (`ParamsSchema`). */
export const USERNAME_MAX_URL = 64;

/** El perfil público de `/u/<username>`, una vez por petición (puerta y página). */
export const perfilDeLaPeticion = cache(async (username: string) => {
  const { prisma } = await import("@/server/db/client");
  const { perfilPublicoPorUsername } = await import("@/server/services/perfil");
  return perfilPublicoPorUsername(prisma, username);
});

/** El reto de `/retos/<código>[-slug]`, una vez por petición (puerta, página y título). */
export const retoDeLaPeticion = cache(async (codigo: string) => {
  const { prisma } = await import("@/server/db/client");
  const { resolverRetoDetalle } = await import("@/server/services/retos-publico");
  return resolverRetoDetalle(prisma, codigo);
});

/** El segmento de la URL tal como lo recibe la página en `params` (decodificado). */
function segmento(crudo: string): string | null {
  try {
    return decodeURIComponent(crudo);
  } catch {
    return null;
  }
}

/**
 * Comprueba el recurso de la ruta de la petición y, si no se puede servir, responde 404 (o 308 al reto
 * con su slug canónico). Fuera de `/u/<x>` y `/retos/<x>` no hace nada ni consulta nada. Como
 * `notFound`, NO vuelve si decide: se llama con `await`.
 */
export async function puertaDelRecurso(): Promise<void> {
  const ruta = await rutaDeLaPeticion();
  if (ruta === null) return;

  const perfil = /^\/u\/([^/]+)\/?$/.exec(ruta);
  if (perfil) {
    const username = segmento(perfil[1]!);
    if (username === null || username.length === 0 || username.length > USERNAME_MAX_URL) {
      notFound();
    }
    if (!(await perfilDeLaPeticion(username))) notFound();
    return;
  }

  const reto = /^\/retos\/([^/]+)\/?$/.exec(ruta);
  if (reto) {
    const codigo = segmento(reto[1]!);
    if (codigo === null) notFound();
    const r = await retoDeLaPeticion(codigo);
    if (r.tipo === "noEncontrado") notFound();
    if (r.tipo === "redirect") await redirigirPermanente(r.a);
  }
}
