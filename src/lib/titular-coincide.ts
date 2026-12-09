/**
 * ¿ES EL TITULAR DE LA CUENTA LA PERSONA QUE VERIFICÓ SU IDENTIDAD? (PV4) — PURA.
 *
 * Compara el nombre del documento (nombre y apellidos, los DOS campos que da Didit, por separado) con
 * el titular que la persona escribió para su cuenta bancaria. Solo hay dos respuestas: «COINCIDE» (se
 * puede cobrar en esa cuenta) o «REVISION» (lo mira una persona del equipo). Nunca un «no»: un titular
 * raro no es un fraude, es algo que hay que mirar, y quien decide es el admin.
 *
 * ┌─ LA REGLA (decisión del 8 dic, con las correcciones del analista) ─────────────────────────────┐
 * │ COINCIDE si se cumplen LAS TRES a la vez:                                                        │
 * │  1. el primer token del NOMBRE está en el titular;                                               │
 * │  2. el primer token de los APELLIDOS está en el titular;                                         │
 * │  3. todo token del titular está en nombre ∪ apellidos (o es una partícula).                      │
 * │ «José García» vale para José María García López (los dos primeros están y no sobra nada); «Ana   │
 * │ García» no vale para Ana Pérez García (falta el primer apellido); «Ana Pérez Gómez» no vale para │
 * │ Ana Pérez (sobra un apellido: puede ser otra persona).                                           │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ LAS PARTÍCULAS, Y LA EXCEPCIÓN QUE NO SE PUEDE QUITAR ─────────────────────────────────────────┐
 * │ «de», «la», «van», «y»… no identifican a nadie y se escriben o no según el banco: se quitan del  │
 * │ nombre y de los apellidos. SALVO si al quitarlas el campo se queda VACÍO: «Le», «Do», «Du»,     │
 * │ «Da», «Van» son apellidos COMPLETOS (Thi Le, Minh Do). Por eso se trabaja con los dos campos por  │
 * │ separado y nunca se parte el nombre completo: partido, «Le» sería una partícula más.             │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LA NORMALIZACIÓN ES LA MISMA EN LOS DOS LADOS (`normalizarNombre`): sin acentos, minúsculas, ß→ss,
 * ue/ae/oe ≡ u/a/o (Müller = Mueller), puntuación → espacio. Un nombre que tras normalizar no es
 * latino (王小明, Иван) va a REVISIÓN: comparar alfabetos distintos es transliterar, y transliterar es
 * adivinar.
 */

export type ResultadoTitular = "COINCIDE" | "REVISION";

export interface NombreVerificado {
  nombre: string;
  apellidos: string;
}

/** Las partículas que no identifican a nadie (decisión del 8 dic). */
export const PARTICULAS_NOMBRE: ReadonlySet<string> = new Set([
  "de",
  "del",
  "la",
  "las",
  "los",
  "y",
  "i",
  "e",
  "da",
  "das",
  "do",
  "dos",
  "van",
  "von",
  "der",
  "den",
  "di",
  "du",
  "le",
  "el",
  "zu",
]);

/**
 * Letras latinas que NFKD no descompone: sin esto, «Søren» o «Łukasz» irían a revisión por un
 * carácter que cualquier banco escribe sin el trazo.
 */
const LETRAS_SUELTAS: Readonly<Record<string, string>> = {
  ß: "ss",
  ø: "o",
  æ: "ae",
  œ: "oe",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
};

/**
 * LA NORMALIZACIÓN, igual en los dos lados. Devuelve los tokens, o `null` si queda algo que no es
 * latino (otro alfabeto: a revisión).
 */
export function normalizarNombre(texto: string): string[] | null {
  let s = texto
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  s = s.replace(/[ßøæœłđðþı]/g, (c) => LETRAS_SUELTAS[c] ?? c);
  // Guiones, apóstrofos, puntos, comas y cualquier otro signo: separan, no forman parte del nombre.
  s = s.replace(/[^\p{L}\p{N}\s]/gu, " ");
  // Müller y Mueller son el mismo apellido: se pliegan los dos lados igual.
  s = s.replace(/ue/g, "u").replace(/ae/g, "a").replace(/oe/g, "o");
  s = s.replace(/\s+/g, " ").trim();
  if (s === "") return [];
  if (/[^a-z0-9 ]/.test(s)) return null;
  return s.split(" ");
}

/** Quita las partículas, SALVO si el campo se quedaría vacío (Thi Le, Minh Do). */
function sinParticulas(tokens: string[]): string[] {
  const quedan = tokens.filter((t) => !PARTICULAS_NOMBRE.has(t));
  return quedan.length > 0 ? quedan : tokens;
}

export function coincideTitular(verificado: NombreVerificado, titular: string): ResultadoTitular {
  const nombre = normalizarNombre(verificado.nombre);
  const apellidos = normalizarNombre(verificado.apellidos);
  const delTitular = normalizarNombre(titular);
  if (!nombre || !apellidos || !delTitular) return "REVISION";

  const n = sinParticulas(nombre);
  const a = sinParticulas(apellidos);
  const primerNombre = n[0];
  const primerApellido = a[0];
  if (primerNombre === undefined || primerApellido === undefined || delTitular.length === 0) {
    return "REVISION";
  }

  const enTitular = new Set(delTitular);
  const delDocumento = new Set([...nombre, ...apellidos]);
  const sobra = delTitular.some((t) => !delDocumento.has(t) && !PARTICULAS_NOMBRE.has(t));

  return enTitular.has(primerNombre) && enTitular.has(primerApellido) && !sobra
    ? "COINCIDE"
    : "REVISION";
}

/**
 * EL NOMBRE VERIFICADO TAL COMO SE GUARDA (cifrado): `{"nombre":…,"apellidos":…}`. Hasta la PV4 se
 * guardaba la concatenación «nombre apellidos», que NO se puede partir sin adivinar dónde acaba el
 * nombre: un valor así devuelve `null` y el titular va a revisión manual (falla hacia el admin, nunca
 * hacia «coincide»).
 */
export function serializarNombreVerificado(n: NombreVerificado): string {
  return JSON.stringify({ nombre: n.nombre, apellidos: n.apellidos });
}

export function leerNombreVerificado(texto: string): NombreVerificado | null {
  try {
    const v: unknown = JSON.parse(texto);
    if (
      v !== null &&
      typeof v === "object" &&
      typeof (v as Record<string, unknown>)["nombre"] === "string" &&
      typeof (v as Record<string, unknown>)["apellidos"] === "string"
    ) {
      const r = v as { nombre: string; apellidos: string };
      return { nombre: r.nombre, apellidos: r.apellidos };
    }
    return null;
  } catch {
    return null;
  }
}

/** Lo que un método de pago dice de su titular (PV4). */
export interface TitularDelMetodo {
  verificacionId: string | null;
  titularRevisionDesde: Date | null;
  /** La huella del IBAN; `""` = sin rellenar todavía, o ilegible (PCK). */
  ibanHuella: string;
}

/**
 * ¿SE PUEDE COBRAR CON ESTE MÉTODO? (PV4 · D). Con la puerta de identidad encendida, solo si su titular
 * se comprobó contra la aprobación que la cuenta tiene AHORA (`identidadAprobadaId`) y no está en
 * revisión. Una aprobación ANTIGUA no vale: si la persona se volvió a verificar, el método se revalidó
 * contra el nombre nuevo (`revalidarTitulares`) o está pendiente. Con la puerta apagada, sí (no hay
 * nada con qué comprobarlo, y no se le exige a nadie).
 *
 * SIN HUELLA, NUNCA (PCK), con la puerta como esté: «un IBAN, una cuenta» es antifraude, no identidad, y
 * un método sin huella no ha pasado por ella. O es de antes de la PV4 y el worker aún no lo ha rellenado,
 * o es ILEGIBLE (no se descifra): ahí ni el admin podría pagar al destino que la retirada copiaría.
 */
export function metodoCobrable(
  metodo: TitularDelMetodo,
  identidadAprobadaId: string | null,
  exigida: boolean,
): boolean {
  if (metodo.ibanHuella === "") return false;
  if (!exigida) return true;
  return (
    metodo.titularRevisionDesde === null &&
    metodo.verificacionId !== null &&
    metodo.verificacionId === identidadAprobadaId
  );
}

/** Cómo se le enseña un método a su dueño: cobrable, pendiente de revisión, o sin comprobar. */
export type EstadoTitularVisible = "COMPROBADO" | "PENDIENTE" | "SIN_COMPROBAR";

export function estadoTitularVisible(
  metodo: TitularDelMetodo,
  identidadAprobadaId: string | null,
  exigida: boolean,
): EstadoTitularVisible {
  if (metodoCobrable(metodo, identidadAprobadaId, exigida)) return "COMPROBADO";
  return metodo.titularRevisionDesde !== null ? "PENDIENTE" : "SIN_COMPROBAR";
}

/** El nombre verificado en una línea, para el panel (solo el admin lo ve). */
export function nombreVerificadoEnUnaLinea(texto: string): string {
  const n = leerNombreVerificado(texto);
  return n ? `${n.nombre} ${n.apellidos}` : texto;
}
