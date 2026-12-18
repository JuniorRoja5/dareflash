import { z } from "zod";

import { PAQUETES_BOOST, DEFAULT_CURRENCY, RATE_LIMITS } from "@/config/constants";
import { PaqueteBoostSchema } from "@/config/esquemas";
import { conTipo } from "@/lib/pago-tipo";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk, rateLimitKey } from "@/server/http/api";
import { textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * EL CLIENTE SOLO MANDA LA CLAVE DEL PAQUETE. Ni el precio ni el número de boosts viajan desde el
 * navegador: se resuelven en servidor contra `PAQUETES_BOOST`. Por eso es imposible colar "el pack
 * de 10 por un dólar" — el importe no es un dato de entrada, es una consecuencia.
 */
const CuerpoSchema = z.object({ packageId: PaqueteBoostSchema });

/**
 * POST /api/boost/checkout — abre el pago de un paquete de boosts.
 *
 * Mutante normal: `mutatingRoute` (Origin / sesión / CSRF) y además EMAIL VERIFICADO, la misma
 * barrera antifraude que votar, comentar o denunciar. Comprar es una acción con efectos.
 *
 * LA `metadata` ES EL PUENTE con el webhook: Stripe nos la devuelve tal cual al confirmar, y es de
 * donde sale a quién acreditar y qué. Va en la SESIÓN porque la sesión es lo que identifica la
 * compra de nuestro lado (ver `boost-compra`).
 *
 * NO ACREDITA NADA. Abrir un pago no es haber cobrado: los boosts los da el webhook cuando Stripe
 * confirma. Acreditar aquí sería regalar créditos a quien abre el formulario y lo cierra.
 */
export const POST = mutatingRoute(async (req, { user, env, prisma }) => {
  const t = await textosApi(req);
  const { rateLimit } = await import("@/server/security/rate-limit");
  const { clienteStripe, PagosNoDisponibles } = await import("@/server/pagos/stripe");

  if (user.emailVerified === null) {
    return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoPara"), 403);
  }

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success) return apiError("VALIDATION", t("eligeUnPaquete"), 400);
  const paquete = PAQUETES_BOOST[cuerpo.data.packageId];

  const rl = await rateLimit(prisma, {
    key: `boost:checkout:${rateLimitKey(env.AUTH_SECRET, user.userId)}`,
    ...RATE_LIMITS.BOOST_CHECKOUT_PER_USER,
  });
  if (!rl.allowed) {
    return apiError("RATE_LIMITED", t("demasiadosIntentosEspera"), 429);
  }

  // El idioma de la página de Stripe y el correo de la cuenta: lo común a los tres Checkout (PQA-1).
  const { parametrosComunesCheckout, vueltaCheckout } =
    await import("@/server/pagos/checkout-comun");
  const comunes = await parametrosComunesCheckout(req, prisma, user.userId);
  // Y la vuelta, en el mismo idioma (PQA-2).
  const vueltaPago = await vueltaCheckout(
    req,
    env.APP_URL,
    "/boosts?compra=ok",
    "/boosts?compra=cancelada",
  );

  try {
    const stripe = clienteStripe(env.STRIPE_SECRET_KEY);
    const sesion = await stripe.checkout.sessions.create({
      ...comunes,
      mode: "payment",
      // El importe NO sale del cliente: se construye aquí con el precio del catálogo.
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: DEFAULT_CURRENCY.toLowerCase(),
            unit_amount: paquete.precioCents,
            product_data: {
              // Lo que lee quien paga en la página de Stripe: en su idioma (P5b3).
              name: t("productoBoosts", { n: paquete.boosts }),
            },
          },
        },
      ],
      // Lo que el webhook necesita saber. Nada más: ni el precio (lo resuelve del catálogo) ni
      // datos personales que no hagan falta ahí. Y el TIPO, que es lo que le dice al webhook que
      // esta compra es suya: los demás la reciben también y la descartan (ver `lib/pago-tipo`).
      metadata: conTipo("boost", { userId: user.userId, packageId: cuerpo.data.packageId }),
      // VUELVE A /boosts, que es desde donde se compró y donde está el saldo. Antes apuntaba a
      // /perfil, que no tenía nada que recoger: el usuario volvía de pagar a una pantalla que no
      // mencionaba la compra. Los dos valores de `?compra=` los lee esa página y nadie más.
      ...vueltaPago,
    });

    if (!sesion.url) {
      console.error(`[boost] Stripe no devolvió URL para la sesión ${sesion.id}`);
      return apiError("PAGO_NO_DISPONIBLE", t("losPagosNo"), 503);
    }
    return apiOk({ url: sesion.url });
  } catch (e) {
    // Falta de configuración o fallo de Stripe: copy humano fuera, detalle al log. En pantalla no
    // aparece ni "STRIPE_SECRET_KEY" ni el error del SDK.
    const porConfig = e instanceof PagosNoDisponibles;
    console.error(`[boost] abrir pago de ${user.userId}: ${e instanceof Error ? e.message : e}`);
    return apiError(porConfig ? "PAGO_NO_CONFIGURADO" : "PAGO_NO_DISPONIBLE", t("losPagosNo"), 503);
  }
});
