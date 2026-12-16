import { z } from "zod";

import { MetodoRetiradaSchema } from "@/config/esquemas";
import type { ClaveApi, MensajeApi } from "@/textos/mensaje-api";

import type { ErrorCampo } from "./cuenta-wise";

/**
 * EL CUERPO DE UN MÉTODO DE COBRO Y SU COPY, en un sitio y no en dos.
 *
 * Lo usan las DOS rutas que aceptan un destino: `POST /api/metodos-pago` (alta) y
 * `PUT /api/metodos-pago/[id]` (sustituir). Vive aquí y no en una de ellas porque un fichero de ruta
 * de Next solo puede exportar sus verbos: compartirlo desde allí no es una opción, y copiarlo sería
 * dejar dos validaciones del mismo dato libres de separarse — justo con el dato que, mal escrito, se
 * congela en todas las solicitudes futuras.
 *
 * El método sale del CATÁLOGO (`MetodoRetiradaSchema`), y hoy el catálogo es solo `BANK`.
 *
 * DESDE LA PCI, LA CUENTA ES LA DE WISE: el país del banco, la moneda en que se recibe, el tipo de
 * cuenta de Wise, sus campos (claves de Wise → valor) y el titular. Aquí solo se comprueba la FORMA
 * (tipos y topes); qué campos hacen falta y con qué reglas lo decide `prepararCuenta` contra los
 * requisitos de verdad de Wise. Un cuerpo de antes (`{ metodo, iban, titular }`) ya no vale: sin
 * moneda ni dirección no se puede pagar desde Wise.
 */
export const CuerpoMetodoPagoSchema = z.object({
  metodo: MetodoRetiradaSchema,
  pais: z.string().length(2),
  moneda: z.string().regex(/^[A-Z]{3}$/),
  tipo: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  valores: z
    .record(z.string().min(1).max(60), z.string().max(255))
    .refine((v) => Object.keys(v).length <= 40),
  titular: z.string().min(2).max(120),
});

export type CuerpoMetodoPago = z.infer<typeof CuerpoMetodoPagoSchema>;

/**
 * El copy por motivo de rechazo. Lo que la persona puede hacer algo con, nunca el código: "IBAN
 * inválido" no le dice qué mirar, "revisa el IBAN: no parece completo" sí.
 */
/**
 * La frase de cada rechazo, como CLAVE del espacio `api` (P5b3): la compone la ruta, en el idioma de
 * quien llama.
 */
export const MENSAJE_METODO_PAGO: Record<string, ClaveApi> = {
  SIN_CIFRADO: "retiradaNoDisponible",
  DEMASIADOS: "metodoPagoDemasiados",
  IBAN_INVALIDO: "metodoPagoIbanInvalido",
  TITULAR_VACIO: "metodoPagoTitularVacio",
  METODO_DESCONOCIDO: "metodoPagoDesconocido",
  // PV4: esa cuenta bancaria ya está ligada (para siempre) a otra cuenta de RevolFlash.
  IBAN_EN_OTRA_CUENTA: "ibanEnOtraCuenta",
};

/**
 * LEE EL CUERPO y, si no vale, dice POR QUÉ con una frase que se pueda enseñar.
 *
 * ┌─ UN MÉTODO FUERA DEL CATÁLOGO NO ES UN "NO HEMOS PODIDO PROCESAR" ────────────────────────────┐
 * │ Quien manda `metodo: "CRYPTO"` (una app vieja en caché, un formulario de antes de retirar la  │
 * │ cripto, una integración a mano) no ha mandado basura: ha pedido algo que ya no existe. Se le   │
 * │ dice qué SÍ se puede, en vez del genérico de validación, que no le dice qué cambiar.          │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export function leerCuerpoMetodoPago(
  json: unknown,
):
  | { ok: true; entrada: CuerpoMetodoPago }
  | { ok: false; codigo: "METODO_DESCONOCIDO" | "VALIDATION"; mensaje: MensajeApi } {
  const cuerpo = CuerpoMetodoPagoSchema.safeParse(json);
  if (cuerpo.success) return { ok: true, entrada: cuerpo.data };
  const metodo = (json as { metodo?: unknown } | null)?.metodo;
  if (!MetodoRetiradaSchema.safeParse(metodo).success) {
    return {
      ok: false,
      codigo: "METODO_DESCONOCIDO",
      mensaje: { clave: "metodoPagoDesconocido" },
    };
  }
  return { ok: false, codigo: "VALIDATION", mensaje: { clave: "noHemosPodido" } };
}

/**
 * EL RECHAZO DE `prepararCuenta` (la cuenta contra Wise), como código y frase de la API. Con campos
 * que no pasan, la frase los NOMBRA por su etiqueta de Wise (`etiquetas`), en el idioma de quien llama:
 * el formulario ya los marcaba uno a uno, y esto es la red por si el navegador no los vio.
 */
export function mensajeRechazoCuenta(
  rechazo:
    "PAIS_NO_VALIDO" | "MONEDA_NO_DISPONIBLE" | "TIPO_NO_DISPONIBLE" | "CAMPOS" | "TITULAR_VACIO",
  errores: readonly ErrorCampo[],
  etiquetas: Readonly<Record<string, string>>,
): MensajeApi {
  switch (rechazo) {
    case "PAIS_NO_VALIDO":
      return { clave: "cuentaPaisNoValido" };
    case "MONEDA_NO_DISPONIBLE":
      return { clave: "cuentaMonedaNoDisponible" };
    case "TIPO_NO_DISPONIBLE":
      return { clave: "cuentaTipoNoDisponible" };
    case "TITULAR_VACIO":
      return { clave: "metodoPagoTitularVacio" };
    case "CAMPOS":
      // Si lo único que falla son los dígitos de control de un IBAN, la frase dice exactamente eso
      // (la misma que el formulario pone debajo del campo): «revisa estos datos: IBAN» no ayuda.
      if (errores.length > 0 && errores.every((e) => e.motivo === "IBAN")) {
        return { clave: "cuentaIban" };
      }
      return {
        clave: "cuentaCampos",
        params: {
          campos: [...new Set(errores.map((e) => etiquetas[e.clave] ?? e.clave))].join(", "),
        },
      };
  }
}
