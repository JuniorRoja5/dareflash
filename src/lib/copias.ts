/**
 * COPIAS DE SEGURIDAD DE LA BASE DE DATOS (PBK) — la parte PURA: nombres, retención, calendario y el
 * estado que mira el aviso. Sin red, sin disco y sin reloj propio (`ahora` entra siempre por parámetro):
 * así se prueba todo con fechas fijas, también las de un cambio de hora.
 *
 * TODO EN UTC. El nombre lleva la hora UTC con su `Z`, y las horas de la copia y de la prueba son UTC:
 * el último domingo de marzo y de octubre no hay hora repetida ni hora que falte, así que ni se duplica
 * ni se salta una copia.
 */
import {
  COPIAS_HORA_UTC,
  COPIAS_MAX_HORAS,
  COPIAS_PRUEBA_MAX_DIAS,
  COPIAS_PRUEBA_UTC,
  COPIAS_RETENCION,
  COPIAS_REVISION_HORA_UTC,
} from "@/config/constants";

const HORA_MS = 60 * 60 * 1000;
const DIA_MS = 24 * HORA_MS;

/** El directorio de las copias en el destino. */
export const DIR_COPIAS = "bd";
/** El directorio de los resultados de la prueba semanal. */
export const DIR_PRUEBAS = "pruebas";

/**
 * EL PATRÓN DE UNA COPIA: `bd/AAAA/MM/copia-AAAAMMDDTHHMMSSZ.sql.gz.gpg`. Se exige entero, y que el
 * directorio (año/mes) sea el de la fecha del nombre. La poda SOLO borra lo que casa con esto: un fichero
 * que alguien deje a mano en la zona no lo toca nunca.
 */
const PATRON_COPIA =
  /^bd\/(\d{4})\/(\d{2})\/copia-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.sql\.gz\.gpg$/;

/** El patrón de un resultado de la prueba semanal: `pruebas/prueba-AAAAMMDDTHHMMSSZ-ok.json` (o `-fallo`). */
const PATRON_PRUEBA =
  /^pruebas\/prueba-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-(ok|fallo)\.json$/;

const dos = (n: number) => String(n).padStart(2, "0");

/** `AAAAMMDDTHHMMSSZ` de un instante, en UTC. */
function sello(fecha: Date): string {
  return (
    `${fecha.getUTCFullYear()}${dos(fecha.getUTCMonth() + 1)}${dos(fecha.getUTCDate())}` +
    `T${dos(fecha.getUTCHours())}${dos(fecha.getUTCMinutes())}${dos(fecha.getUTCSeconds())}Z`
  );
}

/** La fecha de seis grupos numéricos, o `null` si no es una fecha real (un 31 de febrero no lo es). */
function fechaDe(g: string[]): Date | null {
  const [a, m, d, h, mi, s] = g.map(Number) as [number, number, number, number, number, number];
  const f = new Date(Date.UTC(a, m - 1, d, h, mi, s));
  const ok =
    f.getUTCFullYear() === a &&
    f.getUTCMonth() === m - 1 &&
    f.getUTCDate() === d &&
    f.getUTCHours() === h &&
    f.getUTCMinutes() === mi &&
    f.getUTCSeconds() === s;
  return ok ? f : null;
}

/** El nombre (ruta en el destino) de la copia hecha en `fecha`. */
export function nombreCopia(fecha: Date): string {
  return `${DIR_COPIAS}/${fecha.getUTCFullYear()}/${dos(fecha.getUTCMonth() + 1)}/copia-${sello(fecha)}.sql.gz.gpg`;
}

/** La fecha de una copia por su nombre, o `null` si el nombre no casa EXACTAMENTE con el patrón. */
export function fechaDeCopia(nombre: string): Date | null {
  const m = PATRON_COPIA.exec(nombre);
  if (!m) return null;
  const resto = m.slice(3, 9);
  if (m[1] !== resto[0] || m[2] !== resto[1]) return null; // el directorio no es el de la fecha
  return fechaDe(resto);
}

/** El nombre del resultado de una prueba de restauración. */
export function nombrePrueba(fecha: Date, ok: boolean): string {
  return `${DIR_PRUEBAS}/prueba-${sello(fecha)}-${ok ? "ok" : "fallo"}.json`;
}

/** Fecha y resultado de una prueba por su nombre, o `null` si no casa con el patrón. */
export function leerNombrePrueba(nombre: string): { fecha: Date; ok: boolean } | null {
  const m = PATRON_PRUEBA.exec(nombre);
  if (!m) return null;
  const fecha = fechaDe(m.slice(1, 7));
  return fecha ? { fecha, ok: m[7] === "ok" } : null;
}

/** `AAAA-MM-DD` del día UTC de un instante. */
export function diaUtc(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

/** `AAAA-Www` de la semana ISO (lunes a domingo) de un instante, en UTC. */
export function semanaIso(fecha: Date): string {
  const d = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
  const diaSemana = d.getUTCDay() || 7; // lunes = 1 … domingo = 7
  d.setUTCDate(d.getUTCDate() + 4 - diaSemana); // el jueves de esa semana decide el año
  const inicioAno = Date.UTC(d.getUTCFullYear(), 0, 1);
  const semana = Math.ceil(((d.getTime() - inicioAno) / DIA_MS + 1) / 7);
  return `${d.getUTCFullYear()}-W${dos(semana)}`;
}

/** Las copias válidas de una lista, de la más nueva a la más vieja. */
export function copiasOrdenadas(nombres: readonly string[]): { nombre: string; fecha: Date }[] {
  return nombres
    .map((nombre) => ({ nombre, fecha: fechaDeCopia(nombre) }))
    .filter((c): c is { nombre: string; fecha: Date } => c.fecha !== null)
    .sort((a, b) => b.fecha.getTime() - a.fecha.getTime() || (a.nombre < b.nombre ? 1 : -1));
}

/** La copia más nueva de un día UTC (`AAAA-MM-DD`), o `null`. */
export function copiaDelDia(nombres: readonly string[], dia: string): string | null {
  return copiasOrdenadas(nombres).find((c) => diaUtc(c.fecha) === dia)?.nombre ?? null;
}

/**
 * QUÉ SE BORRA. Lista de nombres → los que sobran según la retención (7 diarias, 4 semanales, 6
 * mensuales: en cada periodo se queda la copia MÁS NUEVA de ese periodo, y los periodos se cuentan por
 * las copias que hay, no por el calendario: un hueco de días no vacía la retención).
 *
 * ┌─ NUNCA SE PODA SI LA COPIA DE HOY NO SE CONFIRMÓ ──────────────────────────────────────────────────┐
 * │ `confirmada` es la copia de esta ejecución YA SUBIDA Y VERIFICADA (bajada de nuevo y con el mismo  │
 * │ sha256). Sin ella (`null`), o si no está en la lista, no se borra NADA. Si la subida de hoy falla  │
 * │ varios días seguidos, la retención no puede ir comiéndose las copias buenas que quedan: podar es   │
 * │ hacer sitio para una copia nueva, y sin copia nueva no hay sitio que hacer.                        │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Solo devuelve nombres que casan con el patrón. Lo demás (un fichero ajeno, un nombre mal formado) no
 * se toca nunca.
 */
export function aPodar(
  nombres: readonly string[],
  confirmada: string | null,
  retencion: { diarias: number; semanales: number; mensuales: number } = COPIAS_RETENCION,
): string[] {
  if (confirmada === null || !nombres.includes(confirmada) || !fechaDeCopia(confirmada)) return [];
  const copias = copiasOrdenadas(nombres);
  const conservar = new Set<string>([confirmada]);
  const periodos: [(f: Date) => string, number][] = [
    [diaUtc, retencion.diarias],
    [semanaIso, retencion.semanales],
    [(f) => diaUtc(f).slice(0, 7), retencion.mensuales],
  ];
  for (const [periodo, cuantos] of periodos) {
    const vistos = new Set<string>();
    for (const c of copias) {
      const p = periodo(c.fecha);
      if (vistos.has(p)) continue; // ya se queda la más nueva de ese periodo
      if (vistos.size >= cuantos) break;
      vistos.add(p);
      conservar.add(c.nombre);
    }
  }
  return copias
    .filter((c) => !conservar.has(c.nombre))
    .map((c) => c.nombre)
    .reverse();
}

/** Los resultados de prueba que sobran: se quedan los `conservar` más nuevos. Solo nombres del patrón. */
export function pruebasAPodar(nombres: readonly string[], conservar: number): string[] {
  return nombres
    .map((nombre) => ({ nombre, p: leerNombrePrueba(nombre) }))
    .filter((x): x is { nombre: string; p: { fecha: Date; ok: boolean } } => x.p !== null)
    .sort((a, b) => b.p.fecha.getTime() - a.p.fecha.getTime())
    .slice(conservar)
    .map((x) => x.nombre);
}

/** La prueba más nueva que salió BIEN, o `null`. */
export function ultimaPruebaOk(nombres: readonly string[]): Date | null {
  let mejor: Date | null = null;
  for (const n of nombres) {
    const p = leerNombrePrueba(n);
    if (p?.ok && (!mejor || p.fecha > mejor)) mejor = p.fecha;
  }
  return mejor;
}

/** El instante de HOY (día UTC de `ahora`) a una hora y minuto UTC. */
function hoyA(ahora: Date, hora: number, minuto: number): Date {
  return new Date(
    Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate(), hora, minuto),
  );
}

/**
 * ¿Toca la copia diaria? Si ya pasó la hora de hoy y el día de hoy no está RESUELTO (`resuelto` es el
 * último día UTC para el que se intentó o ya había copia). Si el proceso estaba parado a la hora (un
 * despliegue, un reinicio), la hace al volver: una ejecución perdida se recupera sola.
 */
export function tocaCopia(ahora: Date, resuelto: string | null): boolean {
  return (
    ahora >= hoyA(ahora, COPIAS_HORA_UTC.hora, COPIAS_HORA_UTC.minuto) && resuelto !== diaUtc(ahora)
  );
}

/** ¿Toca la prueba semanal? El domingo UTC, pasada su hora, si ese día no está resuelto. */
export function tocaPrueba(ahora: Date, resuelto: string | null): boolean {
  return (
    ahora.getUTCDay() === COPIAS_PRUEBA_UTC.diaSemana &&
    ahora >= hoyA(ahora, COPIAS_PRUEBA_UTC.hora, COPIAS_PRUEBA_UTC.minuto) &&
    resuelto !== diaUtc(ahora)
  );
}

/** La próxima revisión del worker: el siguiente instante a la hora fija UTC, estrictamente después de `ahora`. */
export function proximaRevisionCopias(ahora: Date): Date {
  const hoy = hoyA(ahora, COPIAS_REVISION_HORA_UTC, 0);
  return hoy > ahora ? hoy : new Date(hoy.getTime() + DIA_MS);
}

export interface EstadoCopias {
  /** Horas enteras desde la última copia, o `null` si no hay ninguna. */
  ultimaHaceH: number | null;
  /** ¿Hay una prueba de restauración buena de hace menos de `COPIAS_PRUEBA_MAX_DIAS`? */
  pruebaOk: boolean;
  /** ¿Hay que avisar? (sin copia, copia vieja o prueba vieja). */
  superado: boolean;
  /** Los motivos, en castellano, para el correo. Vacío si todo va bien. */
  motivos: string[];
}

/**
 * EL ESTADO QUE MIRA EL AVISO, sobre lo que hay en el DESTINO: la fecha de la última copia y la de la
 * última prueba buena. Un umbral estricto: 26 h justas todavía no avisa; 26 h y un segundo, sí.
 */
export function estadoCopias(
  vistas: { ultimaCopia: Date | null; ultimaPruebaOk: Date | null },
  ahora: Date,
): EstadoCopias {
  const motivos: string[] = [];
  const ultimaHaceH =
    vistas.ultimaCopia === null
      ? null
      : Math.floor((ahora.getTime() - vistas.ultimaCopia.getTime()) / HORA_MS);
  if (vistas.ultimaCopia === null) {
    motivos.push("No hay ninguna copia de la base de datos en el destino.");
  } else if (ahora.getTime() - vistas.ultimaCopia.getTime() > COPIAS_MAX_HORAS * HORA_MS) {
    motivos.push(
      `La última copia de la base de datos es de hace ${ultimaHaceH} h (el máximo es ${COPIAS_MAX_HORAS} h).`,
    );
  }
  const pruebaOk =
    vistas.ultimaPruebaOk !== null &&
    ahora.getTime() - vistas.ultimaPruebaOk.getTime() <= COPIAS_PRUEBA_MAX_DIAS * DIA_MS;
  if (!pruebaOk) {
    motivos.push(
      vistas.ultimaPruebaOk === null
        ? "No consta ninguna prueba de restauración que saliera bien."
        : `La última prueba de restauración que salió bien es de hace más de ${COPIAS_PRUEBA_MAX_DIAS} días.`,
    );
  }
  return { ultimaHaceH, pruebaOk, superado: motivos.length > 0, motivos };
}
