/**
 * CÓMO SE NOMBRA EN EL PANEL A UNA PERSONA QUE QUIZÁ BORRÓ SU CUENTA — puro, sin BD.
 *
 * Una cuenta borrada (PBC) sigue existiendo como fila: su `username` pasa a un sello neutro `del_…` y
 * su nombre se vacía. Ese sello no es nadie: escribirlo en un CSV o en una lista del panel lo hace
 * pasar por un usuario. La regla, UNA vez, para todo lo que el equipo lee (los CSV del monedero y de
 * patrocinios, la revisión de titulares): una cuenta viva se nombra por su @; una borrada, o una que
 * ya no está, es «Cuenta eliminada». Antes cada sitio escribía la suya («(cuenta borrada)» con el
 * sello detrás, o el sello a secas).
 */

/** Lo que se escribe en lugar de una cuenta borrada o que ya no está. Nunca su sello `del_…`. */
export const CUENTA_ELIMINADA = "Cuenta eliminada";

/** Lo mínimo de `User` para decidirlo: su @ y si se borró. */
export interface CuentaParaPanel {
  username: string;
  deletedAt: Date | null;
}

/** ¿Sigue viva? (existe y no está borrada). */
export function esCuentaViva<T extends CuentaParaPanel>(u: T | null | undefined): u is T {
  return u !== null && u !== undefined && u.deletedAt === null;
}

/** El @ de una cuenta viva, o `null` si se borró o ya no está. */
export function aliasParaPanel(u: CuentaParaPanel | null | undefined): string | null {
  return esCuentaViva(u) ? u.username : null;
}

/** El @ de una cuenta viva, o «Cuenta eliminada». Para una celda que no puede quedar vacía. */
export function aliasOEliminada(u: CuentaParaPanel | null | undefined): string {
  return aliasParaPanel(u) ?? CUENTA_ELIMINADA;
}

/**
 * UNA PERSONA EN UNA LISTA DEL PANEL (PQA-2), lista para cruzar al cliente. El servidor la construye
 * con `autorParaPanel` y el sello `del_…` NO viaja: de una cuenta borrada salen el @ vacío y
 * `cuentaEliminada`. Así ni el texto ni un `href` (`/u/del_…`) pueden pintarlo, se olvide quien se
 * olvide, porque el dato ya no está.
 */
export interface AutorPanel {
  /** El @ de una cuenta viva; "" si se borró (no hay perfil al que enlazar). */
  username: string;
  displayName: string | null;
  cuentaEliminada: boolean;
}

/** Del `User` (con `deletedAt`) a lo que se puede enseñar en el panel. */
export function autorParaPanel(u: {
  username: string;
  displayName: string | null;
  deletedAt: Date | null;
}): AutorPanel {
  return esCuentaViva(u)
    ? { username: u.username, displayName: u.displayName, cuentaEliminada: false }
    : { username: "", displayName: null, cuentaEliminada: true };
}

/** El nombre que se lee: el visible (o el @) de una cuenta viva, o «Cuenta eliminada». */
export function nombreAutorPanel(a: AutorPanel): string {
  if (a.cuentaEliminada) return CUENTA_ELIMINADA;
  const d = a.displayName?.trim();
  return d ? d : a.username;
}
