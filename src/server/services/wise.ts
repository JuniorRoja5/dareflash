/**
 * EL CLIENTE DE WISE (PCI) — server-only. SOLO LECTURA Y SIN TOKEN.
 *
 * Los premios se pagan en dólares desde Wise, a mano (decisión del 13 dic). Lo único que se le pregunta
 * a Wise desde aquí es qué datos pide el banco de la persona y qué monedas se pueden recibir en cada
 * país. Ni se mueve dinero ni se crean destinatarios: no hay token, y por tanto no hay nada que pueda
 * hacerlo aunque alguien quisiera.
 *
 * Medido en diciembre de 2026, sin token, en `api.wise.com` y `api.wise-sandbox.com`:
 *  - `GET  /v1/account-requirements?source=USD&target=<MON>&sourceAmount=<n>` → los tipos de cuenta y
 *    sus campos. `Accept-Language` (es/en/de) traduce las etiquetas.
 *  - `POST` a la misma URL con `{ type, details }` → los mismos requisitos REFRESCADOS con lo elegido
 *    (p. ej. con `address.country = US` aparece `address.state`).
 *  - `GET  /v1/currencies` → cada moneda con los países a cuyos bancos se puede mandar.
 *  El sandbox antiguo (`api.sandbox.transferwise.tech`) responde 410: no está en la lista de hosts.
 *
 * ┌─ LO QUE VA EN LA URL, Y CON QUÉ TOPES ────────────────────────────────────────────────────────┐
 * │ Solo un código de moneda que es ISO 4217 (`esMonedaIso`): tres mayúsculas que la plataforma    │
 * │ reconoce, nunca lo que escribió alguien tal cual. Cada llamada tiene su tiempo máximo           │
 * │ (`WISE_TIMEOUT_MS`), no sigue redirecciones, y el cuerpo se lee con tope (`WISE_MAX_BYTES`,     │
 * │ `leerCuerpoConTope`): un servidor que responde sin fin no llena la memoria.                     │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ LA CACHÉ: UN DÍA, EN MEMORIA ────────────────────────────────────────────────────────────────┐
 * │ Lo que pide un banco cambia poco, y cada formulario abierto no puede ser una llamada a Wise.   │
 * │ Se guarda por moneda e idioma (`WISE_CACHE_MS`); los refrescos, con tope de entradas           │
 * │ (`WISE_CACHE_MAX_REFRESCOS`), porque su clave lleva lo que escribe la persona. Un FALLO no se  │
 * │ guarda: el siguiente intento vuelve a preguntar.                                               │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * CUALQUIER FALLO ES `WiseNoDisponible` (red, tiempo, un estado que no es 2xx, un cuerpo demasiado
 * grande o con una forma que no se entiende), y nunca lleva el cuerpo de la respuesta. Quien llama
 * responde «Ahora mismo no podemos cargar el formulario de tu banco» y NO guarda nada: un formulario
 * no se acepta nunca sin validarlo contra los requisitos de verdad.
 */
import "server-only";

import {
  HOST_WISE_DEFECTO,
  type HostWise,
  MONEDA_ORIGEN_WISE,
  WISE_CACHE_MAX_REFRESCOS,
  WISE_CACHE_MS,
  WISE_IMPORTE_REFERENCIA,
  WISE_MAX_BYTES,
  WISE_TIMEOUT_MS,
} from "@/config/constants";
import { env } from "@/config/env";
import {
  leerMonedasPorPais,
  leerRequisitos,
  type MonedasPorPais,
  type TipoCuenta,
} from "@/lib/cuenta-wise";
import { esMonedaIso } from "@/lib/moneda-iso";
import { esPaisIso } from "@/lib/paises";
import { leerCuerpoConTope } from "@/server/http/leer-cuerpo-con-tope";

/** Los idiomas en los que se le piden las etiquetas a Wise: los de la app. */
export type IdiomaWise = "es" | "en" | "de";

/** Wise no responde, o responde algo que no se puede usar. Sin el cuerpo: solo qué operación y por qué. */
export class WiseNoDisponible extends Error {
  constructor(operacion: string, detalle: string) {
    super(`Wise ${operacion}: no disponible (${detalle})`);
    this.name = "WiseNoDisponible";
  }
}

/** Una moneda que no es un código ISO 4217: no llega a la URL. */
export class MonedaNoValida extends Error {
  constructor() {
    super("Wise: moneda que no es un código ISO 4217");
    this.name = "MonedaNoValida";
  }
}

/** Un tipo de cuenta con una forma imposible (los de Wise son minúsculas y guiones bajos). */
export class TipoCuentaNoValido extends Error {
  constructor() {
    super("Wise: tipo de cuenta con una forma imposible");
    this.name = "TipoCuentaNoValido";
  }
}

export interface ClienteWise {
  /** País (ISO alpha-2) → las monedas que puede recibir un banco de allí. */
  monedasPorPais(): Promise<MonedasPorPais>;
  /** Los tipos de cuenta de una moneda y sus campos, con las etiquetas en `idioma`. */
  requisitos(moneda: string, idioma: IdiomaWise): Promise<TipoCuenta[]>;
  /**
   * Los requisitos REFRESCADOS con lo elegido (`detalles`, claves de Wise con punto: `address.country`).
   * Quien llama manda solo los campos que obligan a refrescar; el tipo de destinatario lo pone él.
   */
  refrescar(
    moneda: string,
    idioma: IdiomaWise,
    tipo: string,
    detalles: Readonly<Record<string, string>>,
  ): Promise<TipoCuenta[]>;
}

/** Un tipo de Wise: `iban`, `aba`, `swift_code`, `australian_bpay`… */
const TIPO_CUENTA = /^[a-z][a-z0-9_]{0,39}$/;

/** `{ "address.country": "US" }` → `{ address: { country: "US" } }`, como lo espera Wise. */
export function anidar(detalles: Readonly<Record<string, string>>): Record<string, unknown> {
  const raiz: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(detalles)) {
    const partes = clave.split(".");
    let nodo = raiz;
    for (const p of partes.slice(0, -1)) {
      const sig = nodo[p];
      if (typeof sig === "object" && sig !== null) {
        nodo = sig as Record<string, unknown>;
      } else {
        const nuevo: Record<string, unknown> = {};
        nodo[p] = nuevo;
        nodo = nuevo;
      }
    }
    nodo[partes[partes.length - 1]!] = valor;
  }
  return raiz;
}

interface Entrada<T> {
  valor: T;
  hasta: number;
}

/**
 * Crea un cliente contra `base`. La base NO se valida aquí: la de producción sale de `urlWise()` (con la
 * lista cerrada de hosts) y la de los tests es un servidor falso local.
 */
export function crearClienteWise(opciones: {
  base: string;
  /** Reloj inyectable (ms), para probar la caducidad de la caché. */
  ahora?: () => number;
  /** Tiempo máximo por llamada; los tests lo acortan para no esperar `WISE_TIMEOUT_MS`. */
  timeoutMs?: number;
}): ClienteWise {
  const ahora = opciones.ahora ?? Date.now;
  const timeoutMs = opciones.timeoutMs ?? WISE_TIMEOUT_MS;
  const cache = new Map<string, Entrada<unknown>>();
  const refrescos = new Map<string, Entrada<TipoCuenta[]>>();

  async function pedir(
    operacion: string,
    ruta: string,
    idioma: IdiomaWise | null,
    cuerpo?: unknown,
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${opciones.base}${ruta}`, {
        method: cuerpo === undefined ? "GET" : "POST",
        headers: {
          Accept: "application/json",
          ...(idioma ? { "Accept-Language": idioma } : {}),
          ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch (e) {
      const tiempo = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new WiseNoDisponible(operacion, tiempo ? "tiempo agotado" : "fallo de red");
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new WiseNoDisponible(operacion, `HTTP ${res.status}`);
    }
    let bytes: Uint8Array | "DEMASIADO_GRANDE";
    try {
      bytes = await leerCuerpoConTope(res, WISE_MAX_BYTES);
    } catch {
      throw new WiseNoDisponible(operacion, "cuerpo cortado");
    }
    if (bytes === "DEMASIADO_GRANDE")
      throw new WiseNoDisponible(operacion, "respuesta demasiado grande");
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw new WiseNoDisponible(operacion, "respuesta sin JSON");
    }
  }

  async function conCache<T>(clave: string, obtener: () => Promise<T>): Promise<T> {
    const e = cache.get(clave);
    if (e && e.hasta > ahora()) return e.valor as T;
    const valor = await obtener();
    cache.set(clave, { valor, hasta: ahora() + WISE_CACHE_MS });
    return valor;
  }

  /** Lee con la forma propia; una forma que no se entiende es «no disponible», como un 500. */
  function leer<T>(operacion: string, json: unknown, lector: (j: unknown) => T): T {
    try {
      return lector(json);
    } catch (e) {
      throw new WiseNoDisponible(operacion, e instanceof Error ? e.name : "forma inesperada");
    }
  }

  const rutaRequisitos = (moneda: string) =>
    `/v1/account-requirements?source=${MONEDA_ORIGEN_WISE}&target=${moneda}` +
    `&sourceAmount=${WISE_IMPORTE_REFERENCIA}`;

  function monedaValida(moneda: string): string {
    if (!esMonedaIso(moneda)) throw new MonedaNoValida();
    return moneda;
  }

  return {
    monedasPorPais() {
      return conCache("monedas", async () => {
        const json = await pedir("monedas", "/v1/currencies", null);
        return leer("monedas", json, (j) => leerMonedasPorPais(j, esMonedaIso, esPaisIso));
      });
    },

    async requisitos(moneda, idioma) {
      // `async`: una moneda mala es una promesa rechazada, como cualquier otro fallo de esta interfaz.
      const m = monedaValida(moneda);
      return conCache(`requisitos|${m}|${idioma}`, async () => {
        const json = await pedir("requisitos", rutaRequisitos(m), idioma);
        return leer("requisitos", json, leerRequisitos);
      });
    },

    async refrescar(moneda, idioma, tipo, detalles) {
      const m = monedaValida(moneda);
      if (!TIPO_CUENTA.test(tipo)) throw new TipoCuentaNoValido();
      const orden = Object.keys(detalles).sort();
      const clave = `${m}|${idioma}|${tipo}|${JSON.stringify(orden.map((k) => [k, detalles[k]]))}`;
      const e = refrescos.get(clave);
      if (e && e.hasta > ahora()) return e.valor;
      const json = await pedir("refrescar", rutaRequisitos(m), idioma, {
        type: tipo,
        details: anidar(detalles),
      });
      const valor = leer("refrescar", json, leerRequisitos);
      // El más antiguo fuera si no cabe (un `Map` recorre en orden de inserción).
      if (refrescos.size >= WISE_CACHE_MAX_REFRESCOS) {
        const primera = refrescos.keys().next().value;
        if (primera !== undefined) refrescos.delete(primera);
      }
      refrescos.set(clave, { valor, hasta: ahora() + WISE_CACHE_MS });
      return valor;
    },
  };
}

/** El host de Wise: `WISE_API_URL` (solo uno de la lista cerrada, lo valida `env`) o el de siempre. */
export function urlWise(): HostWise {
  return env.WISE_API_URL ?? HOST_WISE_DEFECTO;
}

const CLAVE_GLOBAL = "__dfClienteWise";

/**
 * EL CLIENTE DEL PROCESO, uno por host: la caché vive en él, así que tiene que sobrevivir a la petición.
 * En `globalThis` por la misma razón que `prisma` (en desarrollo, el módulo se recarga).
 */
export function clienteWise(): ClienteWise {
  const base = urlWise();
  const g = globalThis as unknown as Record<
    string,
    { base: string; cliente: ClienteWise } | undefined
  >;
  const actual = g[CLAVE_GLOBAL];
  if (actual && actual.base === base) return actual.cliente;
  const cliente = crearClienteWise({ base });
  g[CLAVE_GLOBAL] = { base, cliente };
  return cliente;
}
