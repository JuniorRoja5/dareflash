/**
 * EL DOCUMENTO DE IDENTIDAD, REDUCIDO A UNA FORMA CANÓNICA (PDC, 16 dic) — puro, sin secretos.
 *
 * De la decisión de Didit (API v3, `id_verifications[]` aprobada) se leen tres campos y nada más:
 * `issuing_state` (el país emisor, ISO 3166-1 alfa-3: «ESP»), `document_type` («Identity Card»,
 * «Passport», «Driver's License»…) y `document_number`. NO se guardan: con ellos se calcula una huella
 * (`huellasDocumento`, en `server/security/cifrado-pagos`) y se descartan.
 *
 * LA CANÓNICA tiene que dar lo MISMO para el mismo documento escrito de dos formas, o la huella no
 * reconoce a la misma persona: el número sin espacios, guiones ni puntos y en mayúsculas («12.345.678-z»
 * y «12345678Z» son uno), el tipo en minúsculas y con un espacio entre palabras, el país en mayúsculas.
 * Lo que no tiene forma (un país que no son tres letras, un número vacío tras limpiarlo) es `null`, y
 * `null` no habilita: quien llama falla cerrada.
 */

export interface DocumentoDidit {
  /** `issuing_state`, ISO alfa-3. */
  pais: string;
  /** `document_type`, tal como lo da Didit. */
  tipo: string;
  /** `document_number`, tal como lo da Didit. */
  numero: string;
}

/** La forma canónica `PAÍS|tipo|NÚMERO`, o `null` si algún campo no tiene forma. */
export function canonicaDeDocumento(d: DocumentoDidit): string | null {
  const pais = d.pais.trim().toUpperCase();
  const tipo = d.tipo.trim().toLowerCase().replace(/\s+/g, " ");
  const numero = d.numero.toUpperCase().replace(/[\s.\-/]/g, "");
  if (!/^[A-Z]{3}$/.test(pais) || tipo === "" || !/^[A-Z0-9]{3,40}$/.test(numero)) return null;
  return `${pais}|${tipo}|${numero}`;
}
