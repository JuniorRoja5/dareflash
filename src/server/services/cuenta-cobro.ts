/**
 * LA CUENTA DONDE COBRAR, VALIDADA CONTRA LO QUE PIDE WISE (PCI) — server-only.
 *
 * El formulario del monedero pinta los campos que Wise pide para el banco y la moneda elegidos, y los
 * valida en el navegador con la MISMA función (`validarCuenta`). Pero el navegador no decide: aquí el
 * servidor vuelve a pedir los requisitos (con la misma caché del cliente de Wise), REFRESCADOS con lo
 * que la persona eligió, y valida contra ellos. Un campo obligatorio que falta, un valor que no pasa la
 * expresión de Wise o una dirección incompleta se rechazan aunque el navegador los mande.
 *
 * ┌─ SI WISE NO RESPONDE, NO SE GUARDA NADA ──────────────────────────────────────────────────────┐
 * │ `WiseNoDisponible` sube tal cual: la ruta responde «Ahora mismo no podemos cargar el formulario │
 * │ de tu banco» y no llama al servicio que guarda. Validar «más o menos» sin los requisitos de      │
 * │ verdad congelaría un dato mal escrito en todos los cobros futuros.                              │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LAS ETIQUETAS QUE SE GUARDAN, EN CASTELLANO: la validación pide los requisitos en `es` (las reglas
 * son las mismas en cualquier idioma; cambian solo los textos), y así lo guardado lleva las etiquetas
 * que lee el equipo en el panel, en el orden del formulario de Wise.
 */
import "server-only";

import { PAISES_ISO } from "@/config/constants";
import { IDIOMA_DEL_EQUIPO, type Idioma } from "@/lib/formato";
import {
  camposDeRefresco,
  conDireccionObligatoria,
  type ErrorCampo,
  esDireccion,
  LEGAL_TYPE,
  LEGAL_TYPE_PARTICULAR,
  tiposParaParticular,
  type TipoCuenta,
  validarCuenta,
  validarTitular,
} from "@/lib/cuenta-wise";
import type { CampoGuardado, DatosCuenta } from "@/lib/datos-cobro";
import { esPaisIso, nombrePais } from "@/lib/paises";

import { type ClienteWise, type IdiomaWise, MonedaNoValida } from "./wise";

/** Cuántas veces se refresca como mucho: un refresco puede traer un campo nuevo que también refresca. */
const MAX_REFRESCOS = 3;

/**
 * LOS REQUISITOS FINALES DE UN TIPO DE CUENTA para lo que la persona ha elegido: se refresca con el
 * tipo de destinatario (siempre particular) y los campos que obligan a refrescar que ya tienen valor,
 * hasta que el conjunto de esos campos no cambia. `null` = ese tipo no existe (o no para particulares).
 */
export async function requisitosDelTipo(
  cliente: ClienteWise,
  entrada: {
    moneda: string;
    idioma: IdiomaWise;
    tipo: string;
    valores: Readonly<Record<string, string>>;
  },
): Promise<TipoCuenta | null> {
  const base = tiposParaParticular(await cliente.requisitos(entrada.moneda, entrada.idioma));
  let actual = base.find((t) => t.tipo === entrada.tipo) ?? null;
  for (let i = 0; actual && i < MAX_REFRESCOS; i += 1) {
    const claves = camposDeRefresco(actual);
    const detalles: Record<string, string> = { [LEGAL_TYPE]: LEGAL_TYPE_PARTICULAR };
    for (const k of claves) {
      const v = entrada.valores[k];
      if (typeof v === "string" && v.trim() !== "") detalles[k] = v.trim();
    }
    const refrescado = tiposParaParticular(
      await cliente.refrescar(entrada.moneda, entrada.idioma, entrada.tipo, detalles),
    ).find((t) => t.tipo === entrada.tipo);
    if (!refrescado) return null;
    const nuevas = camposDeRefresco(refrescado);
    const estable = nuevas.length === claves.length && nuevas.every((k) => claves.includes(k));
    actual = refrescado;
    if (estable) break;
  }
  return actual;
}

export type RechazoCuenta =
  | "PAIS_NO_VALIDO"
  /** Esa moneda no se puede recibir en un banco de ese país (según Wise). */
  | "MONEDA_NO_DISPONIBLE"
  /** Ese tipo de cuenta no existe para esa moneda, o no para particulares. */
  | "TIPO_NO_DISPONIBLE"
  /** Uno o varios campos no pasan los requisitos: van en `errores`. */
  | "CAMPOS"
  | "TITULAR_VACIO";

export type CuentaPreparada =
  | { ok: true; datos: DatosCuenta }
  | { ok: false; rechazo: Exclude<RechazoCuenta, "CAMPOS"> }
  | { ok: false; rechazo: "CAMPOS"; errores: ErrorCampo[] };

/** Lo que manda el formulario. Ya pasó por el esquema de la ruta (tipos y longitudes). */
export interface EntradaCuenta {
  pais: string;
  moneda: string;
  tipo: string;
  valores: Readonly<Record<string, string>>;
  titular: string;
}

/**
 * VALIDA UNA CUENTA CONTRA WISE y la deja lista para cifrar. No guarda nada: eso es de `metodos-pago`,
 * que solo recibe lo que sale de aquí. `WiseNoDisponible` sube (ver la cabecera).
 */
export async function prepararCuenta(
  cliente: ClienteWise,
  entrada: EntradaCuenta,
): Promise<CuentaPreparada> {
  const pais = entrada.pais.trim().toUpperCase();
  if (!esPaisIso(pais)) return { ok: false, rechazo: "PAIS_NO_VALIDO" };

  const monedas = (await cliente.monedasPorPais()).get(pais) ?? [];
  if (!monedas.includes(entrada.moneda)) return { ok: false, rechazo: "MONEDA_NO_DISPONIBLE" };

  let tipo: TipoCuenta | null;
  try {
    tipo = await requisitosDelTipo(cliente, {
      moneda: entrada.moneda,
      idioma: IDIOMA_DEL_EQUIPO,
      tipo: entrada.tipo,
      valores: entrada.valores,
    });
  } catch (e) {
    if (e instanceof MonedaNoValida) return { ok: false, rechazo: "MONEDA_NO_DISPONIBLE" };
    throw e;
  }
  if (!tipo) return { ok: false, rechazo: "TIPO_NO_DISPONIBLE" };

  const conDireccion = conDireccionObligatoria(tipo, entrada.valores["address.country"] ?? null);
  const r = validarCuenta(conDireccion, entrada.valores);
  const titular = validarTitular(entrada.titular);
  if (!r.ok) return { ok: false, rechazo: "CAMPOS", errores: r.errores };
  if (titular === null) return { ok: false, rechazo: "TITULAR_VACIO" };

  const guardados: CampoGuardado[] = [];
  const direccion: CampoGuardado[] = [];
  for (const c of conDireccion.campos) {
    if (c.clave === LEGAL_TYPE) continue;
    const valor = r.valores[c.clave];
    if (valor === undefined) continue;
    const nombre = c.valores?.find((v) => v.clave === valor)?.nombre;
    const g: CampoGuardado = {
      clave: c.clave,
      etiqueta: c.etiqueta,
      valor,
      ...(nombre ? { nombre } : {}),
    };
    (esDireccion(c.clave) ? direccion : guardados).push(g);
  }

  return {
    ok: true,
    datos: {
      v: 2,
      pais,
      moneda: entrada.moneda,
      tipo: tipo.tipo,
      tituloTipo: tipo.titulo,
      campos: guardados,
      direccion,
      titular,
    },
  };
}

/** Un país al que se puede pagar, con las monedas que puede recibir un banco de allí. */
export interface DestinoPais {
  codigo: string;
  nombre: string;
  monedas: { codigo: string; nombre: string }[];
}

/**
 * LOS PAÍSES Y SUS MONEDAS para el formulario, con los nombres en `idioma` (`Intl.DisplayNames`) y
 * ORDENADOS AQUÍ por su nombre: el ICU del navegador no ordena como el de Node, y una lista ordenada
 * en el cliente no hidrataría igual.
 *
 * TODOS LOS PAÍSES, también los que no tienen ninguna moneda en Wise (Venezuela, p. ej.): esos llegan
 * con `monedas: []`. Antes se quitaban, y quien vive allí buscaba su país, no lo encontraba y no sabía
 * por qué. Ahora lo elige y el formulario le dice que Wise no paga a bancos de allí y que lo que
 * cuenta es dónde está su banco. Guardar una cuenta así sigue siendo imposible: `prepararCuenta`
 * rechaza el país sin moneda igual que antes.
 */
export async function destinosDeCobro(
  cliente: ClienteWise,
  idioma: Idioma,
): Promise<DestinoPais[]> {
  const porPais = await cliente.monedasPorPais();
  const nombres = new Intl.DisplayNames([idioma], { type: "currency" });
  const nombreMoneda = (m: string) => {
    try {
      return nombres.of(m) ?? m;
    } catch {
      return m;
    }
  };
  return PAISES_ISO.map((codigo) => ({
    codigo,
    nombre: nombrePais(codigo, idioma),
    monedas: (porPais.get(codigo) ?? []).map((m) => ({ codigo: m, nombre: nombreMoneda(m) })),
  })).sort((a, b) => a.nombre.localeCompare(b.nombre, idioma));
}

/**
 * Las etiquetas de los campos de un tipo de cuenta en `idioma` (clave de Wise → etiqueta), para NOMBRAR
 * en la respuesta los campos que no pasan. Si Wise no responde ahora, vacío: la frase sale con las
 * claves, que es peor pero no miente.
 */
export async function etiquetasDelTipo(
  cliente: ClienteWise,
  entrada: {
    moneda: string;
    idioma: IdiomaWise;
    tipo: string;
    valores: Readonly<Record<string, string>>;
  },
  /** Las de la dirección que añadimos nosotros (`etiquetasDeDireccion`): valen si Wise no la trae. */
  respaldo: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  try {
    // REFRESCADOS con lo escrito, como al validar: el estado de EE. UU. solo existe tras refrescar con
    // la dirección allí, y sin esto el rechazo lo nombraba por su clave («address.state»).
    const t = await requisitosDelTipo(cliente, entrada);
    return {
      ...respaldo,
      ...Object.fromEntries((t?.campos ?? []).map((c) => [c.clave, c.etiqueta])),
    };
  } catch {
    return { ...respaldo };
  }
}
