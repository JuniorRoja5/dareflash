/**
 * EL IDIOMA ELEGIDO DE UNA CUENTA (Fase 11 · P5c1): guardarlo y leerlo fuera de una petición.
 *
 * Una sola regla de entrada y de lectura, `idiomaParaGuardar` (`lib/idioma-preferencia`): un idioma del
 * catálogo o nada. La BD la repite con un CHECK. Reciben el cliente por parámetro, como el resto.
 */
import type { Idioma } from "@/lib/formato";
import { IDIOMA_SIN_PETICION } from "@/lib/formato";
import { idiomaParaGuardar } from "@/lib/idioma-preferencia";
import type { Db } from "@/server/db/types";

/**
 * EL IDIOMA EN QUE SE LE HABLA A ALGUIEN SIN PETICIÓN (para la P7: sus correos, el push). El que eligió
 * si vale; si no (no eligió, cuenta inexistente, valor de otra versión), el de siempre: castellano.
 */
export async function idiomaDeUsuario(db: Db, userId: string): Promise<Idioma> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { idioma: true } });
  return idiomaParaGuardar(u?.idioma) ?? IDIOMA_SIN_PETICION;
}

/** Guarda la elección. Un valor fuera del catálogo LANZA: quien llama ya debió validarlo. */
export async function guardarIdiomaUsuario(db: Db, userId: string, idioma: Idioma): Promise<void> {
  const valido = idiomaParaGuardar(idioma);
  if (valido === null) throw new Error("idioma fuera del catálogo");
  await db.user.updateMany({ where: { id: userId }, data: { idioma: valido } });
}

/**
 * AL ENTRAR (login): si la cuenta NO tiene preferencia y el navegador traía una válida, se guarda la del
 * navegador; si ya tenía, manda la de la cuenta y no se toca. Atómico (`idioma IS NULL` en el `where`):
 * dos logins a la vez no se pisan. Devuelve la que queda en la cuenta, para dejar la cookie igual.
 */
export async function idiomaTrasEntrar(
  db: Db,
  userId: string,
  deLaCuenta: Idioma | null,
  delNavegador: Idioma | null,
): Promise<Idioma | null> {
  if (deLaCuenta !== null) return deLaCuenta;
  if (delNavegador === null) return null;
  const r = await db.user.updateMany({
    where: { id: userId, idioma: null },
    data: { idioma: delNavegador },
  });
  if (r.count === 1) return delNavegador;
  // Otro (un login a la vez, la ruta de preferencia) la puso entre tanto: manda la que quedó.
  return idiomaDeUsuario(db, userId);
}
