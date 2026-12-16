import "server-only";

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

import { env } from "@/config/env";
import { canonicaDeCuenta, canonicasDeBusqueda, type DatosCobro } from "@/lib/datos-cobro";
import { canonicaDeDocumento, type DocumentoDidit } from "@/lib/documento-identidad";
import { normalizarIban } from "@/lib/retirada";

/**
 * CIFRADO DE LOS DATOS DE PAGO (AES-256-GCM).
 *
 * Un IBAN y su titular en claro en la base de datos son una fuga con nombre y apellidos: basta
 * una copia de seguridad perdida o un `SELECT` de más. Aquí se guardan cifrados y solo se
 * descifran en el punto donde hacen falta de verdad — el panel del admin que hace la transferencia.
 *
 * ┌─ SECRETO PROPIO, NO `AUTH_SECRET` ────────────────────────────────────────────────────────────┐
 * │ Podría derivarse de `AUTH_SECRET` como las subclaves de CSRF o de IP, y sería más cómodo. No  │
 * │ se hace a propósito: rotar `AUTH_SECRET` —cerrar todas las sesiones, algo que puede tocar     │
 * │ hacer un martes cualquiera— dejaría los datos de pago ILEGIBLES para siempre. Son dos cosas   │
 * │ con vidas distintas y radios de daño distintos, así que llevan secretos distintos.            │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ FALLA CERRADA ───────────────────────────────────────────────────────────────────────────────┐
 * │ `PAGOS_SECRET` es OPCIONAL en `env` —tiene que serlo: el build corre sin ninguna variable—,   │
 * │ así que la comprobación va aquí, al usarlo. Sin secreto no se cifra: se LANZA. La alternativa │
 * │ —guardar el dato en claro "mientras tanto"— es exactamente la fuga que esto evita, y además   │
 * │ silenciosa. Que la solicitud falle es ruidoso, y lo ruidoso se arregla.                       │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * FORMATO VERSIONADO `v1:iv:tag:dato` (las tres partes en base64url). La versión va delante para
 * poder rotar algún día sin adivinar qué hay guardado: un valor viejo se sigue reconociendo por su
 * prefijo. Hoy solo existe `v1`.
 */

/** Prefijo de versión. Cambia SOLO si cambia el algoritmo o la derivación de la clave. */
const VERSION = "v1";

/**
 * EL DOMINIO DE LA SUBCLAVE: de un mismo `PAGOS_SECRET` salen claves DISTINTAS para cosas distintas,
 * y un dato cifrado en un dominio no se descifra en otro (GCM lo rechaza). `pagos.v1` es el de siempre
 * —sus bytes no pueden cambiar: hay datos guardados con él— e `identidad.v1` el del nombre verificado
 * (PV1). Un dominio nuevo, para otra cosa, se añade aquí.
 */
type Dominio = "pagos.v1" | "identidad.v1" | "huella-iban.v1" | "huella-documento.v1";
const DOMINIO_PAGOS: Dominio = "pagos.v1";
const DOMINIO_IDENTIDAD: Dominio = "identidad.v1";
/** La HUELLA del IBAN (PV4): un HMAC, no un cifrado. Su clave no cifra nada ni descifra nada. */
const DOMINIO_HUELLA_IBAN: Dominio = "huella-iban.v1";
/** La HUELLA del documento de identidad (PDC): otro HMAC, con su propio dominio. */
const DOMINIO_HUELLA_DOCUMENTO: Dominio = "huella-documento.v1";

class SinSecretoDePagos extends Error {
  constructor() {
    super(
      "PAGOS_SECRET no está configurado: no se pueden cifrar los datos de pago, así que no se guardan.",
    );
    this.name = "SinSecretoDePagos";
  }
}

/** La clave de 32 bytes de un dominio. Se deriva del secreto para no usar el valor crudo del entorno. */
function derivar(secreto: string, dominio: Dominio): Buffer {
  return createHmac("sha256", secreto).update(dominio).digest();
}

/** La clave ACTUAL de un dominio de cifrado: con ella se cifra siempre. */
function clave(dominio: Dominio): Buffer {
  const secreto = env.PAGOS_SECRET;
  if (!secreto) throw new SinSecretoDePagos();
  return derivar(secreto, dominio);
}

/**
 * ┌─ LA ROTACIÓN DE `PAGOS_SECRET` (PRS) ─────────────────────────────────────────────────────────┐
 * │ Mientras `PAGOS_SECRET_ANTERIOR` está puesta, descifrar prueba la clave actual y, si GCM       │
 * │ rechaza la etiqueta, la anterior. Cifrar usa SIEMPRE la actual. `scripts/rotar-pagos-secret`  │
 * │ recifra lo viejo; cuando `--comprobar` da 0, la anterior se quita.                            │
 * │                                                                                                │
 * │ Nadie apunta con qué clave se descifró UN dato: solo se cuentan (`descifradosConAnterior`).   │
 * │ Un log por dato diría, a quien lo lea, qué filas siguen con la clave vieja.                   │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
function claveAnterior(dominio: Dominio): Buffer | null {
  const anterior = env.PAGOS_SECRET_ANTERIOR;
  return anterior ? derivar(anterior, dominio) : null;
}

let conAnterior = 0;

/** Cuántos datos se han descifrado con la clave ANTERIOR en este proceso. Solo un número. */
export function descifradosConAnterior(): number {
  return conAnterior;
}

/** ¿Está el sistema en condiciones de aceptar datos de pago? Para decirlo ANTES de pedirlos. */
export function cifradoDePagosDisponible(): boolean {
  return Boolean(env.PAGOS_SECRET);
}

/**
 * Cifra un dato de pago. Devuelve la cadena que va a la columna, nunca el original.
 *
 * El IV es ALEATORIO en cada llamada y eso no es opcional con GCM: repetir un IV con la misma clave
 * rompe el cifrado entero, no solo ese mensaje. Por eso se genera aquí y no se pasa desde fuera.
 */
export function cifrarDatoDePago(texto: string): string {
  return cifrar(texto, DOMINIO_PAGOS);
}

function cifrar(texto: string, dominio: Dominio): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave(dominio), iv);
  const dato = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    c.getAuthTag().toString("base64url"),
    dato.toString("base64url"),
  ].join(":");
}

/**
 * Descifra un dato de pago. SOLO desde el camino del admin que procesa el pago.
 *
 * Si el valor fue manipulado, GCM lo detecta al comprobar la etiqueta y esto LANZA. Es la diferencia
 * entre cifrar y cifrar con autenticación: aquí no se puede cambiar un dígito de un IBAN guardado y
 * que salga otro IBAN válido al leerlo.
 */
export function descifrarDatoDePago(guardado: string): string {
  return descifrar(guardado, DOMINIO_PAGOS);
}

function descifrar(guardado: string, dominio: Dominio): string {
  return descifrarConClave(guardado, dominio).texto;
}

/** Con qué clave se descifró: para recifrar (PRS). Nunca sale de este fichero hacia un log. */
type ClaveUsada = "ACTUAL" | "ANTERIOR";

function descifrarConClave(
  guardado: string,
  dominio: Dominio,
): { texto: string; clave: ClaveUsada } {
  const partes = guardado.split(":");
  if (partes.length !== 4 || partes[0] !== VERSION) {
    throw new Error(`Dato de pago con formato desconocido (${partes[0] ?? "vacío"}).`);
  }
  const [, iv, tag, dato] = partes as [string, string, string, string];
  const actual = clave(dominio);
  try {
    return { texto: abrir(actual, iv, tag, dato), clave: "ACTUAL" };
  } catch (e) {
    // GCM rechaza la etiqueta: o el dato está roto, o es de la clave anterior. Sin anterior, el error
    // de siempre.
    const anterior = claveAnterior(dominio);
    if (!anterior) throw e;
    const texto = abrir(anterior, iv, tag, dato);
    conAnterior += 1;
    return { texto, clave: "ANTERIOR" };
  }
}

function abrir(k: Buffer, iv: string, tag: string, dato: string): string {
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(dato, "base64url")), d.final()]).toString("utf8");
}

/**
 * RECIFRAR (PRS), para `scripts/rotar-pagos-secret`: `null` si el dato ya está con la clave ACTUAL
 * (no hay nada que hacer), o el mismo dato cifrado con la actual si solo lo abría la anterior. Si no lo
 * abre ninguna, LANZA (ilegible). Nunca devuelve el texto en claro.
 */
export function recifrarDatoDePago(guardado: string): string | null {
  return recifrar(guardado, DOMINIO_PAGOS);
}

/** Lo mismo para el nombre verificado (`identidad.v1`). */
export function recifrarNombreVerificado(guardado: string): string | null {
  return recifrar(guardado, DOMINIO_IDENTIDAD);
}

function recifrar(guardado: string, dominio: Dominio): string | null {
  const { texto, clave: usada } = descifrarConClave(guardado, dominio);
  return usada === "ACTUAL" ? null : cifrar(texto, dominio);
}

/**
 * EL NOMBRE VERIFICADO (PV1), cifrado en SU dominio (`identidad.v1`): con el mismo secreto, pero otra
 * clave. Un nombre verificado no se descifra como dato de pago, ni al revés. Sin `PAGOS_SECRET`, lanza
 * igual que los datos de pago, y la puerta de identidad se cierra (`verificacionDisponible`).
 */
export function cifrarNombreVerificado(nombre: string): string {
  return cifrar(nombre, DOMINIO_IDENTIDAD);
}

/** Descifra el nombre verificado. Solo para la comparación con el titular del IBAN y el panel. */
export function descifrarNombreVerificado(guardado: string): string {
  return descifrar(guardado, DOMINIO_IDENTIDAD);
}

/**
 * LA HUELLA DE UN IBAN (PV4): HMAC-SHA256 del IBAN NORMALIZADO (`normalizarIban`, aquí dentro), en hex (64
 * caracteres), con la clave del dominio `huella-iban.v1`. Sirve para saber si dos métodos —de la misma
 * cuenta o de dos— son la misma cuenta bancaria SIN descifrar nada, y para «un IBAN, una cuenta».
 *
 * Un HMAC y no un hash a secas: los IBAN son un espacio pequeño y con estructura, y un SHA-256 sin clave
 * se invierte probando. Con la clave, la huella no dice nada a quien solo tenga la base de datos.
 *
 * Es DETERMINISTA a propósito (la misma entrada, la misma huella): por eso NO es un cifrado y por eso
 * tiene su propio dominio, distinto del de los datos de pago y del de la identidad. Sin `PAGOS_SECRET`
 * (ni `PAGOS_HUELLA_SECRET`) lanza, como todo lo de este fichero: sin huella no se guarda un método.
 *
 * ┌─ LA CLAVE DE LA HUELLA NO ES LA DEL CIFRADO (PRS) ────────────────────────────────────────────┐
 * │ Sale de `PAGOS_HUELLA_SECRET` si está puesta y, si no, de `PAGOS_SECRET` (como antes: ninguna  │
 * │ huella guardada cambia). Rotar `PAGOS_SECRET` empieza por fijar `PAGOS_HUELLA_SECRET` con el   │
 * │ valor viejo, y las huellas no se tocan: las de un IBAN cuyo método se borró NO SE PUEDEN       │
 * │ recalcular (el IBAN no está guardado en ninguna parte), y «un IBAN, una cuenta» es para siempre.│
 * │                                                                                                 │
 * │ Por eso, si algún día cambia la clave de la huella, la vieja va a                              │
 * │ `PAGOS_HUELLA_SECRETS_ANTERIORES` y NO SE QUITA NUNCA: `huellasIban` devuelve la huella con la  │
 * │ actual (la primera, la que se guarda) y con cada anterior, y quien comprueba busca todas.      │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ES LA ÚNICA PUERTA A LA HUELLA: nadie más calcula una (lo vigila `tests/huellas-iban-censo`).
 */
export function huellasIban(iban: string): [actual: string, ...anteriores: string[]] {
  // Normaliza AQUÍ, no quien llama: una huella calculada sobre un IBAN sin normalizar es una cuenta
  // «nueva» con el mismo dinero detrás.
  return huellasDeCanonica(normalizarIban(iban));
}

/**
 * LA HUELLA DE CUALQUIER CUENTA (PCI): la de su forma CANÓNICA (`canonicaDeCuenta`), con la misma clave
 * y el mismo dominio que la del IBAN. Para una cuenta con IBAN, la canónica ES el IBAN normalizado, así
 * que su huella es exactamente la de `huellasIban`: las huellas guardadas antes de Wise siguen
 * bloqueando igual. Las demás (ABA, CLABE, sort code…) llevan delante su clase y no chocan con un IBAN.
 */
export function huellasCuenta(datos: DatosCobro): [actual: string, ...anteriores: string[]] {
  return huellasDeCanonica(canonicaDeCuenta(datos));
}

/**
 * LAS HUELLAS DE LO QUE BUSCA EL ADMIN (PCI): las de cada forma canónica que puede ser ese texto
 * (`canonicasDeBusqueda`), con todas sus claves. El texto no sale de aquí: solo huellas.
 */
export function huellasDeBusqueda(texto: string): string[] {
  return canonicasDeBusqueda(texto).flatMap((c) => huellasDeCanonica(c));
}

function huellasDeCanonica(
  canonica: string,
  dominio: Dominio = DOMINIO_HUELLA_IBAN,
): [actual: string, ...anteriores: string[]] {
  const [actual, ...anteriores] = secretosDeHuella().map((s) =>
    createHmac("sha256", derivar(s, dominio)).update(canonica).digest("hex"),
  );
  return [actual!, ...anteriores];
}

/**
 * LA HUELLA DEL DOCUMENTO DE IDENTIDAD (PDC, 16 dic): HMAC-SHA256 de su forma canónica
 * (`canonicaDeDocumento`: país emisor + tipo + número normalizado), en hex, con la clave del dominio
 * `huella-documento.v1`. Las mismas reglas que la del IBAN: determinista (por eso no es un cifrado),
 * con clave (un número de documento es un espacio pequeño y con estructura: un hash sin clave se
 * invierte probando), con el secreto de la huella y sus anteriores para siempre, y `null` si el
 * documento no tiene forma (quien llama no habilita).
 *
 * Otro dominio que el del IBAN: una cuenta bancaria y un documento con el mismo texto no dan la misma
 * huella, y la de uno no sirve para buscar el otro.
 */
export function huellasDocumento(
  documento: DocumentoDidit,
): [actual: string, ...anteriores: string[]] | null {
  const canonica = canonicaDeDocumento(documento);
  return canonica === null ? null : huellasDeCanonica(canonica, DOMINIO_HUELLA_DOCUMENTO);
}

/** El secreto de la huella actual y los retirados, en ese orden. */
function secretosDeHuella(): string[] {
  const actual = env.PAGOS_HUELLA_SECRET ?? env.PAGOS_SECRET;
  if (!actual) throw new SinSecretoDePagos();
  // `?? []`: un `env` de pruebas a medida puede no traer la lista (el esquema real la da siempre).
  return [actual, ...(env.PAGOS_HUELLA_SECRETS_ANTERIORES ?? [])];
}

/**
 * La PISTA que sí se puede enseñar: los últimos caracteres del destino. Sirve para que el usuario
 * reconozca su propia retirada ("…4321") sin que nadie descifre nada para pintar una lista.
 *
 * Se queda en CUATRO, también con el IBAN como único destino. Es la convención de los bancos
 * (····4321), y por algo: los últimos dígitos de un IBAN son el número de cuenta, así que cada
 * carácter de más es un trozo más de la cuenta en claro, en una columna que se lista sin descifrar.
 * Con menos, no distingue dos cuentas de la misma persona.
 */
export function pistaDeDestino(destino: string): string {
  const limpio = destino.replace(/\s+/g, "");
  return limpio.slice(-4);
}
