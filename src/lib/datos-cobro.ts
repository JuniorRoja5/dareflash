/**
 * LO QUE HAY DENTRO DE UN `datosPago` (PCI) — puro. El único sitio que sabe leer las dos formas.
 *
 * `datosPago` es el JSON cifrado de un método de cobro (y su copia en cada retirada). Ha tenido dos
 * formas, y las dos siguen guardadas:
 *
 *  - LA DE ANTES DE WISE (`{ iban, titular }`): un IBAN y su titular, sin moneda de cobro ni
 *    dirección. Siguen valiendo para identificar la cuenta, pero hay que COMPLETARLOS (moneda y
 *    dirección) antes del próximo cobro (`completo: false`).
 *  - LA DE WISE (`{ v: 2, … }`): el país del banco, la moneda en que se recibe, el tipo de cuenta de
 *    Wise y sus campos EN EL ORDEN DEL FORMULARIO DE WISE, la dirección y el titular. Es lo que el admin
 *    copia, campo a campo, al pagar desde Wise.
 *
 * Nadie más hace `JSON.parse` de un `datosPago` descifrado: se lee con `leerDatosCobro`, que devuelve
 * una de las dos formas o `null` (un contenido que no es ninguna: se trata como ilegible).
 */
import { normalizarIban } from "@/lib/retirada";

/** Un campo guardado: su clave de Wise, su etiqueta (en castellano, para el panel) y su valor. */
export interface CampoGuardado {
  clave: string;
  etiqueta: string;
  valor: string;
  /** En un `select`/`radio`: el nombre de lo elegido («Corriente», «Texas»). */
  nombre?: string;
}

/** La forma de Wise (v2). */
export interface DatosCuenta {
  v: 2;
  /** El país del BANCO (ISO alpha-2). */
  pais: string;
  /** La moneda en que se recibe (ISO 4217). El premio sale siempre en dólares; Wise convierte. */
  moneda: string;
  /** El tipo de cuenta de Wise (`iban`, `aba`, `mexican`…) y su nombre («IBAN», «ACH»…). */
  tipo: string;
  tituloTipo: string;
  /** Los datos de la cuenta, sin la dirección ni el tipo de destinatario, en el orden de Wise. */
  campos: CampoGuardado[];
  /** La dirección de la persona (las claves `address.*` de Wise), en el orden de Wise. */
  direccion: CampoGuardado[];
  /** El titular de la cuenta (`accountHolderName` en Wise). */
  titular: string;
}

/** La forma de antes de Wise (v1). */
export interface DatosIbanAntiguo {
  v: 1;
  iban: string;
  titular: string;
}

export type DatosCobro = DatosCuenta | DatosIbanAntiguo;

const esTexto = (v: unknown): v is string => typeof v === "string";

function leerCampos(v: unknown): CampoGuardado[] | null {
  if (!Array.isArray(v)) return null;
  const campos: CampoGuardado[] = [];
  for (const c of v) {
    if (typeof c !== "object" || c === null) return null;
    const o = c as Record<string, unknown>;
    if (!esTexto(o["clave"]) || !esTexto(o["etiqueta"]) || !esTexto(o["valor"])) return null;
    campos.push({
      clave: o["clave"],
      etiqueta: o["etiqueta"],
      valor: o["valor"],
      ...(esTexto(o["nombre"]) ? { nombre: o["nombre"] } : {}),
    });
  }
  return campos;
}

/** Lee el JSON ya descifrado. `null` = no es ninguna de las dos formas (ilegible). */
export function leerDatosCobro(texto: string): DatosCobro | null {
  let j: unknown;
  try {
    j = JSON.parse(texto);
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null) return null;
  const o = j as Record<string, unknown>;
  if (o["v"] === 2) {
    const campos = leerCampos(o["campos"]);
    const direccion = leerCampos(o["direccion"]);
    if (
      !campos ||
      !direccion ||
      !esTexto(o["pais"]) ||
      !esTexto(o["moneda"]) ||
      !esTexto(o["tipo"]) ||
      !esTexto(o["tituloTipo"]) ||
      !esTexto(o["titular"])
    ) {
      return null;
    }
    return {
      v: 2,
      pais: o["pais"],
      moneda: o["moneda"],
      tipo: o["tipo"],
      tituloTipo: o["tituloTipo"],
      campos,
      direccion,
      titular: o["titular"],
    };
  }
  if (o["v"] === undefined && esTexto(o["iban"]) && esTexto(o["titular"])) {
    return { v: 1, iban: o["iban"], titular: o["titular"] };
  }
  return null;
}

/** El texto que se cifra. Solo la forma de Wise: la antigua ya no se escribe. */
export function serializarDatosCuenta(d: DatosCuenta): string {
  return JSON.stringify(d);
}

/**
 * LAS CLAVES QUE IDENTIFICAN LA CUENTA, por orden de preferencia, para la PISTA: el IBAN si lo hay, la
 * CLABE, y si no el número de cuenta. Sin distinguir mayúsculas (Wise escribe `IBAN` en EUR).
 */
const IDENTIFICADORES = ["iban", "clabe", "accountnumber"];

/** El dato que identifica la cuenta (IBAN, CLABE, número de cuenta…), sin espacios. */
export function identificadorDeCuenta(d: DatosCobro): string {
  if (d.v === 1) return normalizarIban(d.iban);
  for (const id of IDENTIFICADORES) {
    const c = d.campos.find((x) => x.clave.toLowerCase() === id);
    if (c) return c.valor.replace(/[\s-]+/g, "");
  }
  return (d.campos[0]?.valor ?? "").replace(/[\s-]+/g, "");
}

/** El titular, de cualquiera de las dos formas. */
export function titularDeDatos(d: DatosCobro): string {
  return d.titular;
}

/** El valor de un campo de la forma de Wise (sin distinguir mayúsculas en la clave). */
export function valorDeCampo(d: DatosCuenta, clave: string): string | null {
  const k = clave.toLowerCase();
  return d.campos.find((c) => c.clave.toLowerCase() === k)?.valor ?? null;
}

/** El país de un IBAN (sus dos primeras letras), para un método de antes de Wise. */
export function paisDeIban(iban: string): string {
  return normalizarIban(iban).slice(0, 2);
}

/**
 * LA FORMA CANÓNICA DE UNA CUENTA, la que se convierte en su HUELLA (`huellasCuenta`): dos maneras de
 * escribir la misma cuenta dan la misma cadena. Con IBAN, el IBAN normalizado (idéntico a la huella de
 * antes de Wise). Sin él, el tipo, el país del banco y los campos, normalizados (mayúsculas, sin
 * espacios ni guiones) y en orden de clave.
 */
export function canonicaDeCuenta(d: DatosCobro): string {
  if (d.v === 1) return normalizarIban(d.iban);
  const iban = valorDeCampo(d, "iban");
  if (iban) return normalizarIban(iban);
  const campos = [...d.campos]
    .map((c) => [c.clave.toLowerCase(), c.valor.replace(/[\s-]+/g, "").toUpperCase()] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return `${d.tipo}:${d.pais}:${campos.map(([k, v]) => `${k}=${v}`).join("|")}`;
}
