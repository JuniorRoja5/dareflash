import "server-only";

import type Stripe from "stripe";

import type { Idioma } from "@/lib/formato";
import { ruta, type IdiomaDeTextos } from "@/lib/idioma-ruta";
import type { Db } from "@/server/db/types";
import { idiomaDeFormatoDeLaApi, idiomaDeLaApi } from "@/server/http/textos-api";

/**
 * LO QUE LLEVAN TODOS LOS CHECKOUT DE STRIPE (PQA-1, punto 5): VIP, Boost y créditos.
 *
 *  - `locale`: la página de pago de Stripe en el idioma de la app (el de la cookie de la API, el mismo
 *    con que se escribe el nombre del producto). Sin él, Stripe adivina por el navegador y la persona
 *    que compra en inglés podía pagar en una página en castellano, o al revés.
 *  - `customer_email`: el correo de la cuenta, ya escrito. Sin él la persona lo teclea otra vez, y
 *    un correo distinto manda el recibo de Stripe a otra parte.
 *
 * UN SOLO SITIO para los tres: antes solo el de créditos llevaba el correo y ninguno el idioma. Cada
 * ruta añade lo suyo (modo, precio, metadata, URLs) encima de esto.
 */

/**
 * El idioma de la app → la `locale` de Stripe. Un `Record` sobre `Idioma`: un idioma nuevo sin su
 * correspondencia no compila (y Stripe acepta los tres tal cual).
 */
const LOCALE_STRIPE: Record<Idioma, Stripe.Checkout.SessionCreateParams.Locale> = {
  es: "es",
  en: "en",
  de: "de",
};

export interface ParametrosComunesCheckout {
  locale: Stripe.Checkout.SessionCreateParams.Locale;
  customer_email?: string;
}

/** Los parámetros comunes, sin la E/S: el idioma y el correo ya leídos. Pura. */
export function parametrosComunes(idioma: Idioma, email: string | null): ParametrosComunesCheckout {
  return { locale: LOCALE_STRIPE[idioma], ...(email ? { customer_email: email } : {}) };
}

/**
 * Los parámetros comunes de una petición: el idioma de la API y el correo de la cuenta que paga
 * (una lectura por clave primaria). Una cuenta sin correo abre el pago igual, sin `customer_email`.
 */
export async function parametrosComunesCheckout(
  req: Request,
  db: Db,
  userId: string,
): Promise<ParametrosComunesCheckout> {
  const [idioma, fila] = await Promise.all([
    idiomaDeFormatoDeLaApi(req),
    db.user.findUnique({ where: { id: userId }, select: { email: true } }),
  ]);
  return parametrosComunes(idioma, fila?.email ?? null);
}

/**
 * A DÓNDE VUELVE STRIPE (PQA-2): la página de la app EN SU IDIOMA. La vuelta se escribía a mano en cada
 * ruta (`${APP_URL}/vip?…`) y llevaba a la versión en castellano a quien compraba en inglés o alemán:
 * pagaba en su idioma y volvía a otro. El idioma es el de la cookie de la API, el mismo que el de la
 * `locale` de la página de pago; el prefijo lo pone `ruta`, la misma regla que el resto de enlaces.
 */
export interface VueltaCheckout {
  success_url: string;
  cancel_url: string;
}

/** La vuelta, sin la E/S: el idioma ya leído. Pura. */
export function vuelta(
  appUrl: string,
  idioma: IdiomaDeTextos,
  hrefOk: string,
  hrefCancelada: string,
): VueltaCheckout {
  return {
    success_url: `${appUrl}${ruta(idioma, hrefOk)}`,
    cancel_url: `${appUrl}${ruta(idioma, hrefCancelada)}`,
  };
}

/** La vuelta de una petición: el idioma de su cookie (el mismo que lee `textosApi`). */
export async function vueltaCheckout(
  req: Request,
  appUrl: string,
  hrefOk: string,
  hrefCancelada: string,
): Promise<VueltaCheckout> {
  return vuelta(appUrl, await idiomaDeLaApi(req), hrefOk, hrefCancelada);
}
