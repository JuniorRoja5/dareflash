/**
 * LOS DATOS DE UNA CUENTA BANCARIA, COMO LOS PIDE WISE (PCI) — puro: sin red, sin React, sin servidor.
 *
 * Wise publica, por moneda de destino, qué datos hacen falta para pagar a una cuenta
 * (`GET /v1/account-requirements`): varios TIPOS de cuenta (IBAN, ABA, CLABE, sort code…), cada uno con
 * sus campos, sus reglas (obligatorio, expresión regular, longitud, valores permitidos) y cuáles obligan
 * a volver a preguntar al cambiar (`refreshRequirementsOnChange`). Aquí se LEE esa respuesta y se
 * reduce a una forma propia, cerrada y tipada; el formulario se pinta con ella y el servidor valida con
 * ella. NO hay tablas de países escritas a mano: si Wise cambia lo que pide un banco, cambia aquí solo.
 *
 * ┌─ LO QUE SE QUEDA FUERA DE LA RESPUESTA DE WISE ───────────────────────────────────────────────┐
 * │ `validationAsync` (un validador de Wise al que llamaría el NAVEGADOR: sacaría los datos        │
 * │ bancarios de la persona hacia un tercero mientras escribe), `displayFormat` y cualquier clave  │
 * │ que no se use. Lo que no está en `CampoCuenta` no llega ni al formulario ni a la validación.    │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * FALLA CERRADA: una respuesta con una forma que no se entiende (un campo sin clave, un tipo de campo
 * desconocido, una expresión regular que no compila) LANZA. Quien llama lo trata como «Wise no está
 * disponible»: un formulario no se acepta nunca sin validarlo contra los requisitos de verdad.
 */

import { type TipoCampoWise, VALORES_TIPO_CAMPO_WISE } from "@/config/constants";
import { ibanConControlValido, tieneFormaDeIban } from "@/lib/retirada";

export interface ValorPermitido {
  clave: string;
  nombre: string;
}

export interface CampoCuenta {
  /** La clave de Wise (`accountNumber`, `address.country`…). Con punto, va anidada al mandarla. */
  clave: string;
  /** La etiqueta, ya en el idioma pedido (`Accept-Language`). */
  etiqueta: string;
  tipo: TipoCampoWise;
  requerido: boolean;
  /** Si al cambiarlo hay que volver a preguntar a Wise (pueden aparecer o irse campos). */
  refrescar: boolean;
  /** La expresión regular de Wise, tal cual (se comprueba que compila al leerla). */
  regex: string | null;
  min: number | null;
  max: number | null;
  /** El ejemplo de Wise, para el `placeholder`. `null` si no trae. */
  ejemplo: string | null;
  /** Solo en `select` y `radio`: lo que se puede elegir. */
  valores: ValorPermitido[] | null;
}

export interface TipoCuenta {
  /** El tipo de Wise (`iban`, `aba`, `mexican`, `swift_code`…). */
  tipo: string;
  /** Su nombre para la persona («IBAN», «ACH», «SWIFT»…), en el idioma pedido. */
  titulo: string;
  campos: CampoCuenta[];
}

/** Una respuesta de Wise que no tiene la forma esperada. Nunca lleva el cuerpo: solo qué faltaba. */
export class RespuestaWiseInvalida extends Error {
  constructor(detalle: string) {
    super(`Wise: respuesta con una forma inesperada (${detalle})`);
    this.name = "RespuestaWiseInvalida";
  }
}

const esObjeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const textoODefecto = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v : null;

const enteroONulo = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

function leerValores(v: unknown, clave: string): ValorPermitido[] | null {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v)) throw new RespuestaWiseInvalida(`valores de ${clave}`);
  return v.map((x) => {
    if (!esObjeto(x) || typeof x["key"] !== "string") {
      throw new RespuestaWiseInvalida(`un valor de ${clave}`);
    }
    return { clave: x["key"], nombre: textoODefecto(x["name"]) ?? x["key"] };
  });
}

function leerCampo(g: unknown): CampoCuenta {
  if (!esObjeto(g) || typeof g["key"] !== "string" || g["key"].length === 0) {
    throw new RespuestaWiseInvalida("un campo sin clave");
  }
  const clave = g["key"];
  const tipo = g["type"];
  if (typeof tipo !== "string" || !(VALORES_TIPO_CAMPO_WISE as readonly string[]).includes(tipo)) {
    throw new RespuestaWiseInvalida(`tipo de campo de ${clave}`);
  }
  const regex = textoODefecto(g["validationRegexp"]);
  if (regex !== null) {
    try {
      new RegExp(regex);
    } catch {
      throw new RespuestaWiseInvalida(`la expresión de ${clave}`);
    }
  }
  const valores = leerValores(g["valuesAllowed"], clave);
  if (tipo !== "text" && (valores === null || valores.length === 0)) {
    throw new RespuestaWiseInvalida(`${clave} sin valores para elegir`);
  }
  return {
    clave,
    etiqueta: textoODefecto(g["name"]) ?? clave,
    tipo: tipo as TipoCampoWise,
    requerido: g["required"] === true,
    refrescar: g["refreshRequirementsOnChange"] === true,
    regex,
    min: enteroONulo(g["minLength"]),
    max: enteroONulo(g["maxLength"]),
    ejemplo: textoODefecto(g["example"]),
    valores: tipo === "text" ? null : valores,
  };
}

/**
 * LEE UNA RESPUESTA DE `account-requirements` (la de la consulta o la de un refresco: tienen la misma
 * forma). Un campo de Wise viene envuelto en un «grupo»; cada grupo trae hoy uno, pero si trae varios se
 * aplanan en orden: el orden es el del formulario de Wise, y es el que se enseña y se guarda.
 */
export function leerRequisitos(json: unknown): TipoCuenta[] {
  if (!Array.isArray(json)) throw new RespuestaWiseInvalida("no es una lista");
  return json.map((t) => {
    if (!esObjeto(t) || typeof t["type"] !== "string" || !Array.isArray(t["fields"])) {
      throw new RespuestaWiseInvalida("un tipo de cuenta sin type o sin fields");
    }
    const campos = t["fields"].flatMap((f) => {
      if (!esObjeto(f) || !Array.isArray(f["group"])) {
        throw new RespuestaWiseInvalida(`un campo de ${t["type"]} sin group`);
      }
      return f["group"].map(leerCampo);
    });
    return { tipo: t["type"], titulo: textoODefecto(t["title"]) ?? t["type"], campos };
  });
}

/**
 * EL TIPO DE DESTINATARIO, SIEMPRE PARTICULAR (decisión del 13 dic): se paga a personas. El campo
 * `legalType` no se le pregunta a nadie; lo pone el servidor. Un tipo de cuenta que no admite
 * `PRIVATE` (p. ej. `brazil_business`) no es para nosotros y no se ofrece.
 */
export const LEGAL_TYPE = "legalType";
export const LEGAL_TYPE_PARTICULAR = "PRIVATE";

/** ¿Admite este tipo de cuenta a un particular? Sin campo `legalType`, sí (no lo distingue). */
export function admiteParticular(tipo: TipoCuenta): boolean {
  const campo = tipo.campos.find((c) => c.clave === LEGAL_TYPE);
  if (!campo) return true;
  return campo.valores?.some((v) => v.clave === LEGAL_TYPE_PARTICULAR) ?? false;
}

/** Los tipos de cuenta que se le ofrecen a una persona: los que admiten un particular. */
export function tiposParaParticular(tipos: readonly TipoCuenta[]): TipoCuenta[] {
  return tipos.filter(admiteParticular);
}

// ---------------------------------------------------------------------------------------------------
// LAS MONEDAS DE CADA PAÍS
// ---------------------------------------------------------------------------------------------------

/**
 * QUÉ MONEDAS SE PUEDEN RECIBIR EN UN BANCO DE CADA PAÍS, de `GET /v1/currencies` (sin token).
 *
 * Wise da, por moneda, sus `countryKeywords`: nombres de países, códigos de tres letras y los códigos
 * ISO 3166-1 alpha-2 de los países a cuyos bancos se puede mandar esa moneda. Se usan SOLO los de dos
 * letras mayúsculas que son un país de verdad (`esPais`): los nombres y las siglas de tres letras no
 * aportan nada y los nombres cambian con el idioma.
 *
 * EL ORDEN: primero la moneda «del país» por la convención de ISO 4217 (sus dos primeras letras son el
 * código del país: MXN en MX, AUD en AU), después las demás por orden alfabético. No es una tabla: es
 * una propiedad del propio código de la moneda.
 */
export type MonedasPorPais = ReadonlyMap<string, readonly string[]>;

export function leerMonedasPorPais(
  json: unknown,
  esMoneda: (codigo: string) => boolean,
  esPais: (codigo: string) => boolean,
): MonedasPorPais {
  if (!Array.isArray(json)) throw new RespuestaWiseInvalida("la lista de monedas no es una lista");
  const porPais = new Map<string, Set<string>>();
  for (const m of json) {
    if (!esObjeto(m) || typeof m["code"] !== "string" || !Array.isArray(m["countryKeywords"])) {
      throw new RespuestaWiseInvalida("una moneda sin code o sin countryKeywords");
    }
    const moneda = m["code"];
    if (!esMoneda(moneda)) continue;
    for (const k of m["countryKeywords"]) {
      if (typeof k !== "string" || !/^[A-Z]{2}$/.test(k) || !esPais(k)) continue;
      const set = porPais.get(k) ?? new Set<string>();
      set.add(moneda);
      porPais.set(k, set);
    }
  }
  return new Map(
    [...porPais].map(([pais, monedas]) => [pais, ordenarMonedasDelPais(pais, [...monedas])]),
  );
}

/** La «del país» primero (ISO 4217: empieza por el código del país) y luego por orden alfabético. */
export function ordenarMonedasDelPais(pais: string, monedas: readonly string[]): string[] {
  return [...monedas].sort((a, b) => {
    const pa = a.startsWith(pais) ? 0 : 1;
    const pb = b.startsWith(pais) ? 0 : 1;
    return pa - pb || a.localeCompare(b);
  });
}

// ---------------------------------------------------------------------------------------------------
// LA VALIDACIÓN: LA MISMA EN EL NAVEGADOR Y EN EL SERVIDOR
// ---------------------------------------------------------------------------------------------------

/**
 * LA DIRECCIÓN, SIEMPRE (decisión del 13 dic): con origen USD, Wise pide la dirección de quien recibe,
 * y el estado o la provincia en EE. UU., Canadá y Brasil. Se exige aunque una respuesta de Wise no la
 * marcara obligatoria: pagar sin ella fallaría en Wise el día de pagar, no hoy.
 */
export const CLAVES_DIRECCION = [
  "address.country",
  "address.city",
  "address.firstLine",
  "address.postCode",
] as const;
export const CLAVE_ESTADO = "address.state";
export const PAISES_CON_ESTADO: readonly string[] = ["US", "CA", "BR"];

export const esDireccion = (clave: string): boolean => clave.startsWith("address.");

/**
 * La clave del diccionario (`cobros`) para cada campo de dirección que añadimos NOSOTROS cuando Wise no
 * lo trae: el formulario la pinta como etiqueta, y la API la usa al decir qué campo revisar.
 */
export const ETIQUETA_DIRECCION = {
  "address.country": "direccion_pais",
  "address.city": "direccion_ciudad",
  "address.firstLine": "direccion_calle",
  "address.postCode": "direccion_cp",
  "address.state": "direccion_estado",
} as const;
export type ClaveEtiquetaDireccion = (typeof ETIQUETA_DIRECCION)[keyof typeof ETIQUETA_DIRECCION];

/** Las etiquetas de respaldo de la dirección, con la `t` de `cobros` que pase quien llama. */
export function etiquetasDeDireccion(
  t: (clave: ClaveEtiquetaDireccion) => string,
): Record<string, string> {
  return Object.fromEntries(Object.entries(ETIQUETA_DIRECCION).map(([k, v]) => [k, t(v)]));
}

/**
 * El tipo de cuenta con la dirección OBLIGATORIA: los campos de dirección que trae Wise pasan a
 * requeridos, y si alguno no viene (o el estado, en un país que lo lleva), se añade como texto. Su
 * etiqueta es la propia clave: el formulario pone la suya del diccionario (`cobros.direccion_*`).
 */
export function conDireccionObligatoria(
  tipo: TipoCuenta,
  paisDireccion: string | null,
): TipoCuenta {
  const exigidas: string[] = [...CLAVES_DIRECCION];
  if (paisDireccion && PAISES_CON_ESTADO.includes(paisDireccion)) exigidas.push(CLAVE_ESTADO);
  const campos = tipo.campos.map((c) =>
    exigidas.includes(c.clave) ? { ...c, requerido: true } : c,
  );
  for (const clave of exigidas) {
    if (campos.some((c) => c.clave === clave)) continue;
    campos.push({
      clave,
      etiqueta: clave,
      tipo: "text",
      requerido: true,
      refrescar: false,
      regex: null,
      min: 1,
      max: 255,
      ejemplo: null,
      valores: null,
    });
  }
  return { ...tipo, campos };
}

/** Los campos que obligan a volver a preguntar a Wise (sin el tipo de destinatario, que es fijo). */
export function camposDeRefresco(tipo: TipoCuenta): string[] {
  return tipo.campos.filter((c) => c.refrescar && c.clave !== LEGAL_TYPE).map((c) => c.clave);
}

/**
 * `IBAN`: tiene forma de IBAN pero sus dígitos de control no cuadran (falta, sobra o se cambió una
 * cifra). Va aparte de `FORMATO` porque se le dice a la persona exactamente qué revisar.
 */
export type MotivoCampo = "FALTA" | "FORMATO" | "LARGO" | "VALOR" | "IBAN";

const esCampoIban = (clave: string): boolean => clave.toLowerCase() === "iban";

/** El tipo de Wise de una cuenta SWIFT, y el campo donde va su número de cuenta. */
export const TIPO_SWIFT = "swift_code";
const NUMERO_DE_CUENTA = "accountNumber";

/** ¿Es este valor un IBAN que hay que comprobar? El campo `iban`, o el número de un SWIFT con su forma. */
function llevaIban(tipo: string, clave: string, valor: string): boolean {
  if (esCampoIban(clave)) return true;
  return tipo === TIPO_SWIFT && clave === NUMERO_DE_CUENTA && tieneFormaDeIban(valor);
}

export interface ErrorCampo {
  clave: string;
  motivo: MotivoCampo;
}

/**
 * ¿Pasa esta cuenta los requisitos de Wise? Devuelve los valores LIMPIOS (recortados) y SOLO de los
 * campos que pide Wise —lo demás se descarta: «guardar solo lo que pide Wise»—, con el tipo de
 * destinatario puesto a particular; o la lista de errores por campo, para pintarlos al lado de cada uno.
 *
 * LA EXPRESIÓN DE WISE SE EXIGE ENTERA (`^(?:…)$`): Wise las escribe para un «matches» que casa la
 * cadena completa; con un `test` suelto, una que no esté anclada aceptaría basura alrededor.
 */
export function validarCuenta(
  tipo: TipoCuenta,
  valores: Readonly<Record<string, unknown>>,
): { ok: true; valores: Record<string, string> } | { ok: false; errores: ErrorCampo[] } {
  const limpios: Record<string, string> = {};
  const errores: ErrorCampo[] = [];
  for (const c of tipo.campos) {
    if (c.clave === LEGAL_TYPE) {
      limpios[c.clave] = LEGAL_TYPE_PARTICULAR;
      continue;
    }
    const crudo = Object.hasOwn(valores, c.clave) ? valores[c.clave] : undefined;
    const v = typeof crudo === "string" ? crudo.trim() : "";
    if (v === "") {
      if (c.requerido) errores.push({ clave: c.clave, motivo: "FALTA" });
      continue;
    }
    if (c.tipo === "text") {
      if ((c.min !== null && v.length < c.min) || (c.max !== null && v.length > c.max)) {
        errores.push({ clave: c.clave, motivo: "LARGO" });
        continue;
      }
      if (c.regex !== null && !new RegExp(`^(?:${c.regex})$`).test(v)) {
        errores.push({ clave: c.clave, motivo: "FORMATO" });
        continue;
      }
      // EL IBAN, ADEMÁS, CON LA FORMA DE SIEMPRE: la regex de Wise acepta «ESAB…» (no exige los
      // dígitos de control), y antes de la PCI eso no entraba. Un suelo, no un sustituto de Wise.
      if (esCampoIban(c.clave) && !tieneFormaDeIban(v)) {
        errores.push({ clave: c.clave, motivo: "FORMATO" });
        continue;
      }
      // Y SUS DÍGITOS DE CONTROL (mod-97), en todo campo que sea un IBAN: el campo `iban`, y el número
      // de cuenta de un SWIFT cuando lo que llega tiene forma de IBAN (en Europa, ahí se escribe el
      // IBAN). Un número de cuenta sin esa forma no es un IBAN y no tiene control que mirar.
      if (llevaIban(tipo.tipo, c.clave, v) && !ibanConControlValido(v)) {
        errores.push({ clave: c.clave, motivo: "IBAN" });
        continue;
      }
    } else if (!c.valores?.some((x) => x.clave === v)) {
      errores.push({ clave: c.clave, motivo: "VALOR" });
      continue;
    }
    limpios[c.clave] = v;
  }
  return errores.length > 0 ? { ok: false, errores } : { ok: true, valores: limpios };
}

/** El titular: recortado, de 2 a 120 caracteres. `null` si no vale. */
export const TITULAR_MIN = 2;
export const TITULAR_MAX = 120;
export function validarTitular(titular: unknown): string | null {
  if (typeof titular !== "string") return null;
  const t = titular.trim().replace(/\s+/g, " ");
  return t.length >= TITULAR_MIN && t.length <= TITULAR_MAX ? t : null;
}
