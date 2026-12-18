import { DEFAULT_CURRENCY, PLAN_VIP, RATE_LIMITS, VIP_PRECIO_CENTS } from "@/config/constants";
import { conTipo } from "@/lib/pago-tipo";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk, rateLimitKey } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * POST /api/vip/checkout — abre el pago de la suscripción VIP Mythic.
 *
 * CALCA EL CHECKOUT DE BOOST, con una diferencia: `mode: "subscription"`. El precio NO viaja desde
 * el navegador —se resuelve aquí contra `VIP_PRECIO_CENTS`—, así que no hay forma de colar "el VIP
 * por un dólar": el importe no es un dato de entrada, es una consecuencia.
 *
 * EMAIL VERIFICADO, la misma barrera antifraude que comprar boosts, votar o denunciar.
 *
 * NO ACTIVA NADA. Abrir un pago no es haber cobrado: el VIP lo da el webhook cuando Stripe confirma.
 * Activar aquí sería regalar la suscripción a quien abre el formulario y lo cierra.
 *
 * Y NO SE ABRE UN SEGUNDO PAGO A QUIEN YA ES VIP: cobraría dos veces por lo mismo. La comprobación
 * pasa por el chokepoint (`esVipActivoDe`), no por mirar el estado a mano.
 */
export const POST = mutatingRoute(async (_req, { user, env, prisma }) => {
  const t = await textosApi(_req);
  const { rateLimit } = await import("@/server/security/rate-limit");
  const { clienteStripe, PagosNoDisponibles } = await import("@/server/pagos/stripe");
  const { esVipActivoDe } = await import("@/server/services/vip");

  if (user.emailVerified === null) {
    return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoParaPoderSuscribirte"), 403);
  }

  if (await esVipActivoDe(prisma, user.userId)) {
    return apiError("YA_ACTIVO", t("yaTienesVip"), 409);
  }

  const rl = await rateLimit(prisma, {
    key: `vip:checkout:${rateLimitKey(env.AUTH_SECRET, user.userId)}`,
    ...RATE_LIMITS.BOOST_CHECKOUT_PER_USER,
  });
  if (!rl.allowed) {
    return apiError("RATE_LIMITED", t("demasiadosIntentosEspera"), 429);
  }

  // El idioma de la página de Stripe y el correo de la cuenta: lo común a los tres Checkout (PQA-1).
  const { parametrosComunesCheckout, vueltaCheckout } =
    await import("@/server/pagos/checkout-comun");
  const comunes = await parametrosComunesCheckout(_req, prisma, user.userId);
  // Y la vuelta, en el mismo idioma (PQA-2).
  const vueltaPago = await vueltaCheckout(
    _req,
    env.APP_URL,
    "/vip?suscripcion=ok",
    "/vip?suscripcion=cancelada",
  );

  try {
    const stripe = clienteStripe(env.STRIPE_SECRET_KEY);
    const sesion = await stripe.checkout.sessions.create({
      ...comunes,
      mode: "subscription",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: DEFAULT_CURRENCY.toLowerCase(),
            unit_amount: VIP_PRECIO_CENTS,
            recurring: { interval: "month" },
            product_data: { name: "VIP Mythic" },
          },
        },
      ],
      // El puente con el webhook. En la SESIÓN y además en la SUSCRIPCIÓN: los eventos de
      // renovación y de baja llegan con el objeto `subscription`, no con la sesión, así que sin
      // esto no se sabría de quién es la renovación del mes que viene. El TIPO va en los dos por
      // lo mismo: la sesión llega también a los webhooks de Boost y de créditos, que la descartan
      // por él (ver `lib/pago-tipo`).
      metadata: conTipo("vip", { userId: user.userId, plan: PLAN_VIP }),
      subscription_data: { metadata: conTipo("vip", { userId: user.userId, plan: PLAN_VIP }) },
      ...vueltaPago,
    });

    if (!sesion.url) {
      console.error(`[vip] Stripe no devolvió URL para la sesión ${sesion.id}`);
      return apiError("PAGO_NO_DISPONIBLE", t("lasSuscripcionesNo"), 503);
    }
    return apiOk({ url: sesion.url });
  } catch (e) {
    // Copy humano fuera, detalle al log: en pantalla no aparece ni "STRIPE_SECRET_KEY" ni el error
    // del SDK. Sin claves —que es el estado de hoy— esto es un 503 limpio, no una página rota.
    const porConfig = e instanceof PagosNoDisponibles;
    console.error(`[vip] abrir pago de ${user.userId}: ${e instanceof Error ? e.message : e}`);
    return apiError(
      porConfig ? "PAGO_NO_CONFIGURADO" : "PAGO_NO_DISPONIBLE",
      t("lasSuscripcionesNo"),
      503,
    );
  }
});
