import type Stripe from "stripe";

import { tipoDePago } from "@/lib/pago-tipo";
import { apiError, apiOk, depsRuta } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * POST /api/boost/webhook — Stripe confirma un pago y aquí se acreditan los boosts.
 *
 * ┌─ POR QUÉ ESTA RUTA NO PASA POR `mutatingRoute` ──────────────────────────────────────────────┐
 * │ `mutatingRoute` comprueba Origin, sesión y CSRF. Esto lo llama el SERVIDOR de Stripe: no hay │
 * │ navegador, ni cabecera Origin, ni cookie, ni token al que atar nada. Con el envoltorio, TODOS │
 * │ los webhooks se rechazarían y los pagos se cobrarían sin acreditarse.                         │
 * │                                                                                               │
 * │ Su protección es la FIRMA (`STRIPE_WEBHOOK_SECRET`) sobre el cuerpo crudo, que es más fuerte  │
 * │ que el CSRF: demuestra que el mensaje viene de Stripe y que nadie lo ha tocado. Por eso está  │
 * │ en la lista de exentas de `tests/route-csrf.test.ts`, con esta justificación escrita.         │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EL CUERPO SE LEE CRUDO Y NO SE PARSEA ANTES. La firma se calcula sobre esos bytes exactos; pasar
 * por `req.json()` y volver a serializar cambia espacios y orden, y la firma deja de cuadrar — con
 * el agravante de que parecería que Stripe manda firmas malas.
 *
 * SIEMPRE 200 SALVO FIRMA INVÁLIDA. Un evento que no nos interesa, un paquete desconocido, una
 * moneda ajena o un importe que no cuadra se responden 200: no hay nada que reintentar, y un
 * 4xx/5xx haría que Stripe reenviara en bucle algo que nunca va a ir mejor. Lo que sí es 400 es una
 * firma mala: ahí el mensaje no es de quien dice ser.
 *
 * SOLO LAS COMPRAS DE BOOST (Fase 11 · PW). Stripe manda aquí TODA sesión de Checkout que se
 * complete en la cuenta: también las de créditos de publicidad y las altas de VIP. Las que no son
 * de tipo `boost` se descartan EN SILENCIO —200 y sin log—, porque no son una anomalía: son de otro
 * webhook, que las está tratando. Lo que SÍ es un error es una compra DE BOOST a la que le falta a
 * quién o qué abonar. Una sesión SIN tipo no es de nadie, tampoco de Boost: ver `lib/pago-tipo`.
 *
 * DOS TIPOS DE EVENTO, UNA SOLA COMPRA. `completed` llega en el pago normal y
 * `async_payment_succeeded` en los métodos diferidos. Los dos traen la MISMA sesión, así que los
 * dos derivan la misma clave de idempotencia y acreditan una sola vez (ver `boost-compra`).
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
  const { acreditarCompraBoostSinFallar } = await import("@/server/services/boost-compra");
  const { WEBHOOK_MAX_BYTES } = await import("@/config/constants");
  const { leerCuerpoConTope } = await import("@/server/http/leer-cuerpo-con-tope");

  // CRUDO, antes de nada y sin tocarlo, Y CON UN TOPE QUE CORTA LA LECTURA (PW2): esta ruta no tiene
  // más autenticación que la firma, y leer el cuerpo entero para firmarlo dejaba agotar la memoria.
  const cuerpo = await leerCuerpoConTope(req, WEBHOOK_MAX_BYTES);
  if (cuerpo === "DEMASIADO_GRANDE") {
    // Con su tamaño y sin el cuerpo: si Stripe llegara a pasarse, tiene que verse aquí.
    console.error(
      `[boost/webhook] cuerpo de más de ${WEBHOOK_MAX_BYTES} bytes (Content-Length: ${req.headers.get("content-length") ?? "sin declarar"})`,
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
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (e) {
    if (e instanceof PagosNoDisponibles) {
      // Falta configuración NUESTRA: 503 para que Stripe reintente cuando esté puesta.
      console.error(`[boost/webhook] ${e.message}`);
      return apiError("PAGO_NO_CONFIGURADO", t("pagosNoDisponibles"), 503);
    }
    console.error(`[boost/webhook] firma inválida: ${e instanceof Error ? e.message : e}`);
    return apiError("FIRMA_INVALIDA", t("firmaNoValida"), 400);
  }

  if (!EVENTOS.has(evento.type)) return apiOk({ ignorado: evento.type });

  const sesion = evento.data.object as Stripe.Checkout.Session;
  // DE OTRO PRODUCTO: no es nuestra y no es un error. Antes que nada más, para que ni un pago ajeno
  // sin cobrar ni uno sin la metadata que esperamos nosotros escriban en el log.
  if (tipoDePago(sesion.metadata) !== "boost") return apiOk({ ignorado: "otro_tipo" });

  // Un pago que aún no está cobrado (métodos diferidos) NO acredita: ya llegará su evento.
  if (sesion.payment_status !== "paid") return apiOk({ ignorado: "no_pagado" });

  const userId = sesion.metadata?.["userId"];
  const packageId = sesion.metadata?.["packageId"];
  if (!userId || !packageId) {
    // Una compra DE BOOST sin a quién o qué acreditar. Esto sí es una anomalía: el tipo dice que es
    // nuestra, así que lo que falta lo tendríamos que haber puesto nosotros.
    console.error(`[boost/webhook] sesión ${sesion.id} sin metadata de compra`);
    return apiOk({ ignorado: "sin_metadata" });
  }

  const r = await acreditarCompraBoostSinFallar(prisma, {
    userId,
    packageId,
    sessionId: sesion.id,
    // Los dos se CONTRASTAN contra el catálogo en el servicio, no se usan. La moneda viaja porque
    // un importe sin divisa es una cifra sin unidad: ver la cabecera de `boost-compra`.
    pagadoCents: sesion.amount_total,
    moneda: sesion.currency,
  });

  // 200 también cuando se rechaza o ya estaba: el detalle ya fue al log, y reintentar no arregla
  // un importe que no cuadra. El ÚNICO 5xx es un fallo nuestro que sí puede ir mejor al reintentar.
  if (r.estado === "error") return apiError("ERROR", t("noSePudo"), 500);
  return apiOk({ estado: r.estado });
}
