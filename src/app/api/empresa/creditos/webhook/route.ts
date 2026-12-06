import type Stripe from "stripe";

import { tipoDePago } from "@/lib/pago-tipo";
import { apiError, apiOk, depsRuta } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * POST /api/empresa/creditos/webhook — Stripe confirma la compra de un paquete de créditos de
 * publicidad (P11) y aquí se abona. El gemelo de `/api/boost/webhook`, con SU PROPIO SECRETO:
 * `STRIPE_WEBHOOK_SECRET_CREDITOS` (en Stripe cada endpoint se da de alta aparte y firma con el suyo;
 * verificar con el de otro webhook rechazaría todas las entregas —pasó con VIP—).
 *
 * NO PASA POR `mutatingRoute`: lo llama el servidor de Stripe, sin Origin, cookie ni CSRF. Su única
 * autenticación es la FIRMA sobre el cuerpo CRUDO (exenta en `tests/route-csrf.test.ts`, justificada).
 *
 * SOLO LAS COMPRAS DE CRÉDITOS (Fase 11 · PW). Stripe manda aquí TODA sesión de Checkout de la
 * cuenta —también las de Boost y las altas de VIP—: las que no son de tipo `creditos` se descartan EN
 * SILENCIO (200, sin log). Ver `lib/pago-tipo`.
 *
 * SIEMPRE 200 SALVO FIRMA INVÁLIDA (400) o fallo nuestro reintentable (5xx): un paquete desconocido,
 * otra moneda o un importe que no cuadra no mejoran al reenviarlos.
 */
const EVENTOS: ReadonlySet<string> = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

export async function POST(req: Request) {
  const t = await textosApi(req);
  const { env, prisma } = await depsRuta();
  const { clienteStripe, eventoVerificado, PagosNoDisponibles } =
    await import("@/server/pagos/stripe");
  const { acreditarCompraCreditosSinFallar } = await import("@/server/services/creditos-compra");
  const { WEBHOOK_MAX_BYTES } = await import("@/config/constants");
  const { leerCuerpoConTope } = await import("@/server/http/leer-cuerpo-con-tope");

  // CRUDO, antes de nada y sin tocarlo, Y CON UN TOPE QUE CORTA LA LECTURA (PW2): esta ruta no tiene
  // más autenticación que la firma, y leer el cuerpo entero para firmarlo dejaba agotar la memoria.
  const cuerpo = await leerCuerpoConTope(req, WEBHOOK_MAX_BYTES);
  if (cuerpo === "DEMASIADO_GRANDE") {
    // Con su tamaño y sin el cuerpo: si Stripe llegara a pasarse, tiene que verse aquí.
    console.error(
      `[creditos/webhook] cuerpo de más de ${WEBHOOK_MAX_BYTES} bytes (Content-Length: ${req.headers.get("content-length") ?? "sin declarar"})`,
    );
    return apiError("DEMASIADO_GRANDE", t("cuerpoDeLaPeticionInvalido"), 413);
  }

  let evento: Stripe.Event;
  try {
    const stripe = clienteStripe(env.STRIPE_SECRET_KEY);
    evento = eventoVerificado(
      stripe,
      // Los MISMOS bytes, sin decodificar ni recodificar.
      Buffer.from(cuerpo),
      req.headers.get("stripe-signature"),
      env.STRIPE_WEBHOOK_SECRET_CREDITOS,
      "STRIPE_WEBHOOK_SECRET_CREDITOS",
    );
  } catch (e) {
    if (e instanceof PagosNoDisponibles) {
      // Falta configuración NUESTRA: 503 para que Stripe reintente cuando esté puesta.
      console.error(`[creditos/webhook] ${e.message}`);
      return apiError("PAGO_NO_CONFIGURADO", t("pagosNoDisponibles"), 503);
    }
    console.error(`[creditos/webhook] firma inválida: ${e instanceof Error ? e.message : e}`);
    return apiError("FIRMA_INVALIDA", t("firmaNoValida"), 400);
  }

  if (!EVENTOS.has(evento.type)) return apiOk({ ignorado: evento.type });

  const sesion = evento.data.object as Stripe.Checkout.Session;
  // DE OTRO PRODUCTO: no es nuestra y no es un error.
  if (tipoDePago(sesion.metadata) !== "creditos") return apiOk({ ignorado: "otro_tipo" });

  // Un pago aún no cobrado (métodos diferidos) NO abona: ya llegará su evento.
  if (sesion.payment_status !== "paid") return apiOk({ ignorado: "no_pagado" });

  const empresaId = sesion.metadata?.["empresaId"];
  const packageId = sesion.metadata?.["packageId"];
  if (!empresaId || !packageId) {
    console.error(`[creditos/webhook] sesión ${sesion.id} sin metadata de compra`);
    return apiOk({ ignorado: "sin_metadata" });
  }

  const r = await acreditarCompraCreditosSinFallar(prisma, {
    empresaId,
    packageId,
    sessionId: sesion.id,
    // Se CONTRASTAN contra el catálogo en el servicio, no se usan. La moneda, de la SESIÓN: con una
    // constante nuestra aquí, el servicio compararía nuestra moneda consigo misma.
    pagadoCents: sesion.amount_total,
    moneda: sesion.currency,
  });

  if (r.estado === "error") return apiError("ERROR", t("noSePudo"), 500);
  return apiOk({ estado: r.estado });
}
