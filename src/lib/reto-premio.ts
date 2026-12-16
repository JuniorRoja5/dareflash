/**
 * UN RETO SIN PREMIO NO ES UN RETO (PDC, decisión de Junior del 16 dic) — puro.
 *
 * El premio es lo que se promete a quien gana: un reto con premio 0 se anuncia como algo que no es.
 * Hasta la PDC, la empresa ya no podía proponerlo pero el admin sí podía crearlo y publicarlo. Ahora la
 * regla es UNA para los dos y para las dos puertas, con este validador:
 *  - al CREAR o editar: `camposDeReto` (el esquema que comparten el panel y la propuesta de empresa);
 *  - al PUBLICAR: `publicarReto`, que rechaza el borrador (también uno antiguo, guardado con premio 0
 *    antes de esta regla) y lo repite en el `WHERE` del `UPDATE`.
 *
 * Entero y mayor que cero, en céntimos. Un número que no es entero seguro tampoco vale: no es dinero.
 */
export function premioValido(cents: number): boolean {
  return Number.isSafeInteger(cents) && cents > 0;
}

/** El mínimo, para el `WHERE` de Prisma (`{ gte: PREMIO_MINIMO_CENTS }`) y el `min` del formulario. */
export const PREMIO_MINIMO_CENTS = 1;
