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
import { normalizarIban, tieneFormaDeIban } from "@/lib/retirada";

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

/** Lo que le falta a una cuenta para poder pagarle desde Wise. Solo le pasa a la de antes de Wise. */
export type FaltaCobro = "MONEDA" | "DIRECCION";

export function faltaParaCobrar(d: DatosCobro): FaltaCobro[] {
  if (d.v === 1) return ["MONEDA", "DIRECCION"];
  return d.direccion.length === 0 ? ["DIRECCION"] : [];
}

/** Un dato que el admin copia en el formulario de Wise: su etiqueta, su valor y, en un `select`, su nombre. */
export interface DatoParaCopiar {
  etiqueta: string;
  valor: string;
  nombre?: string;
}

/**
 * LO QUE EL ADMIN NECESITA PARA PAGAR DESDE WISE (PCI · paso 5), en el orden en que lo pide Wise: la
 * moneda de destino, el tipo de cuenta, sus campos, el titular y la dirección. Lo que falta (una cuenta
 * de antes de Wise) va en `falta`, para decirlo en vez de dejar un hueco.
 */
export interface DatosParaPagar {
  moneda: string | null;
  tipo: string;
  campos: DatoParaCopiar[];
  titular: string;
  direccion: DatoParaCopiar[];
  falta: FaltaCobro[];
}

const paraCopiar = (c: CampoGuardado): DatoParaCopiar => ({
  etiqueta: c.etiqueta,
  valor: c.valor,
  ...(c.nombre ? { nombre: c.nombre } : {}),
});

export function datosParaPagar(d: DatosCobro): DatosParaPagar {
  if (d.v === 1) {
    return {
      moneda: null,
      tipo: "IBAN",
      campos: [{ etiqueta: "IBAN", valor: normalizarIban(d.iban) }],
      titular: d.titular,
      direccion: [],
      falta: faltaParaCobrar(d),
    };
  }
  return {
    moneda: d.moneda,
    tipo: d.tituloTipo,
    campos: d.campos.map(paraCopiar),
    titular: d.titular,
    direccion: d.direccion.map(paraCopiar),
    falta: faltaParaCobrar(d),
  };
}

/** El país del banco y la moneda de cobro de cualquiera de las dos formas (la de antes no tiene moneda). */
export function paisYMoneda(d: DatosCobro): { pais: string; moneda: string | null } {
  return d.v === 1
    ? { pais: paisDeIban(d.iban), moneda: null }
    : { pais: d.pais, moneda: d.moneda };
}

/** El país de un IBAN (sus dos primeras letras), para un método de antes de Wise. */
export function paisDeIban(iban: string): string {
  return normalizarIban(iban).slice(0, 2);
}

/** Mayúsculas, sin espacios, guiones ni puntos: «12-34 56» y «123456» son el mismo número. */
const limpio = (v: string): string => v.replace(/[\s.-]+/g, "").toUpperCase();

/**
 * LA FORMA CANÓNICA DE UNA CUENTA, la que se convierte en su HUELLA (`huellasCuenta`): dos maneras de
 * escribir la MISMA cuenta dan la misma cadena, también por dos tipos de Wise distintos.
 *
 *  - CON IBAN (el de antes de Wise, un campo IBAN, o un SWIFT cuyo número de cuenta es un IBAN): el
 *    IBAN normalizado, idéntico a la huella de antes de Wise. Así un IBAN ya ligado a otra cuenta
 *    sigue bloqueando aunque llegue por otro tipo.
 *  - EE. UU. (`aba` y `fedwire_local`, los dos con número de ruta y de cuenta): `ABA:US:ruta:cuenta`.
 *    El tipo de cuenta (corriente o de ahorro) no la identifica: no entra.
 *  - MÉXICO: `CLABE:MX:<18 cifras>` (la CLABE ya incluye banco y cuenta; el CURP/RFC no entra).
 *  - REINO UNIDO: `SORT:GB:sort code:cuenta`. AUSTRALIA: `BSB:AU:bsb:cuenta`.
 *  - SWIFT sin IBAN: `SWIFT:<BIC de 8>:cuenta` (el BIC de 11 solo añade la sucursal).
 *  - CUALQUIER OTRO tipo: el tipo, el país del banco y sus campos, limpios y en orden de clave.
 *
 * Cada clase lleva delante su nombre, así que ninguna choca con un IBAN ni con otra clase.
 */
export function canonicaDeCuenta(d: DatosCobro): string {
  if (d.v === 1) return normalizarIban(d.iban);
  const iban = valorDeCampo(d, "iban");
  if (iban) return normalizarIban(iban);
  const v = (clave: string) => limpio(valorDeCampo(d, clave) ?? "");
  switch (d.tipo) {
    case "aba":
    case "fedwire_local":
      return `ABA:US:${v("abartn")}:${v("accountNumber")}`;
    case "mexican":
      return `CLABE:MX:${v("clabe")}`;
    case "sort_code":
      return `SORT:GB:${v("sortCode")}:${v("accountNumber")}`;
    case "australian":
      return `BSB:AU:${v("bsbCode")}:${v("accountNumber")}`;
    case "swift_code": {
      const cuenta = v("accountNumber");
      if (tieneFormaDeIban(cuenta)) return cuenta;
      return `SWIFT:${v("swiftCode").slice(0, 8)}:${cuenta}`;
    }
  }
  const campos = d.campos
    .map((c) => [c.clave.toLowerCase(), limpio(c.valor)] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return `${d.tipo}:${d.pais}:${campos.map(([k, val]) => `${k}=${val}`).join("|")}`;
}

/**
 * LAS FORMAS CANÓNICAS QUE PUEDE SER LO QUE ESCRIBE EL ADMIN en el buscador del panel (desligar una
 * cuenta, PV4 · F2 generalizado en la PCI). Un dato (con los espacios que traiga): un IBAN o una
 * CLABE. Dos datos separados por un espacio: número de ruta y cuenta (EE. UU.), sort code y cuenta (Reino Unido), BSB y cuenta
 * (Australia), o BIC y cuenta (SWIFT). Se prueban TODAS las que encajan: la huella de una que no existe
 * no encuentra nada. Las de «cualquier otro tipo» no se pueden buscar así (dependen del tipo y de cada
 * campo): esas se desligan desde la cuenta de la persona.
 */
export function canonicasDeBusqueda(texto: string): string[] {
  const r: string[] = [];
  // UN DATO, con los espacios que traiga: un IBAN se escribe en grupos de cuatro, una CLABE en tres.
  const junto = limpio(texto);
  if (tieneFormaDeIban(junto)) r.push(junto);
  if (/^\d{18}$/.test(junto)) r.push(`CLABE:MX:${junto}`);
  // DOS DATOS: el código del banco (ruta, sort code, BSB o BIC) y la cuenta, separados por un espacio.
  const partes = texto.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 2) {
    const [a, b] = [limpio(partes[0]!), limpio(partes[1]!)];
    if (/^[A-Z0-9]{4,34}$/.test(b)) {
      if (/^\d{9}$/.test(a)) r.push(`ABA:US:${a}:${b}`);
      if (/^\d{6}$/.test(a)) r.push(`SORT:GB:${a}:${b}`, `BSB:AU:${a}:${b}`);
      if (/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(a)) {
        r.push(tieneFormaDeIban(b) ? b : `SWIFT:${a.slice(0, 8)}:${b}`);
      }
    }
  }
  return [...new Set(r)];
}
