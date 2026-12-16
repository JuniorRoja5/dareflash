import {
  leerCuerpoMetodoPago,
  MENSAJE_METODO_PAGO,
  mensajeRechazoCuenta,
} from "@/lib/metodo-pago-cuerpo";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";
import { frase, idiomaDeFormatoDeLaApi, textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * POST /api/metodos-pago — guarda un método de cobro, cifrado.
 *
 * EMAIL VERIFICADO: configurar dónde cobrar es una acción con efectos, igual que pedir el cobro.
 *
 * LOS DATOS NO VUELVEN EN LA RESPUESTA, ni siquiera los suyos: la pantalla los acaba de escribir y
 * no los necesita de vuelta. Cada sitio por el que viaja un IBAN es un sitio donde puede quedarse.
 */
export const POST = mutatingRoute(async (req, { prisma }) => {
  const t = await textosApi(req);
  const { AuthError, requireVerifiedUser } = await import("@/server/auth/rbac");
  const { guardarMetodoPago } = await import("@/server/services/metodos-pago");

  let userId: string;
  try {
    userId = (await requireVerifiedUser()).userId;
  } catch (e) {
    if (e instanceof AuthError) {
      return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoAntes"), 403);
    }
    throw e;
  }

  const cuerpo = leerCuerpoMetodoPago(await req.json().catch(() => null));
  if (!cuerpo.ok) return apiError(cuerpo.codigo, frase(t, cuerpo.mensaje), 400);

  // LA CUENTA CONTRA WISE (PCI), ANTES de abrir ninguna transacción: los requisitos de verdad del banco
  // y la moneda, y la validación contra ellos. Si Wise no responde, no se guarda NADA.
  const { clienteWise, WiseNoDisponible } = await import("@/server/services/wise");
  const { etiquetasDelTipo, prepararCuenta } = await import("@/server/services/cuenta-cobro");
  const { etiquetasDeDireccion } = await import("@/lib/cuenta-wise");
  let cuenta;
  try {
    cuenta = await prepararCuenta(clienteWise(), cuerpo.entrada);
  } catch (e) {
    if (e instanceof WiseNoDisponible) {
      return apiError("WISE_NO_DISPONIBLE", t("wiseNoDisponible"), 503);
    }
    throw e;
  }
  if (!cuenta.ok) {
    const errores = cuenta.rechazo === "CAMPOS" ? cuenta.errores : [];
    const etiquetas =
      errores.length > 0
        ? await etiquetasDelTipo(
            clienteWise(),
            {
              moneda: cuerpo.entrada.moneda,
              idioma: await idiomaDeFormatoDeLaApi(req),
              tipo: cuerpo.entrada.tipo,
              valores: cuerpo.entrada.valores,
            },
            etiquetasDeDireccion(await textosApi(req, "cobros")),
          )
        : {};
    return apiError(
      `CUENTA_${cuenta.rechazo}`,
      frase(t, mensajeRechazoCuenta(cuenta.rechazo, errores, etiquetas)),
      400,
    );
  }

  const r = await guardarMetodoPago(prisma, { userId, cuenta: cuenta.datos });
  // LA IDENTIDAD (PV1): su código y su texto salen de UN sitio, el mismo que el de la subida.
  if (!r.ok && r.rechazo === "IDENTIDAD") {
    const { rechazoIdentidad } = await import("@/server/http/identidad-api");
    return rechazoIdentidad(t, r.identidad, "cobrar");
  }
  if (!r.ok) {
    return apiError(
      r.rechazo,
      t(MENSAJE_METODO_PAGO[r.rechazo] ?? "noHemosPodidoGuardarMetodo"),
      409,
    );
  }
  // EL TITULAR (PV4): si no coincide del todo con el nombre verificado, el método se GUARDA pendiente
  // de revisión y la respuesta lo dice (202: aceptado, pero aún no se puede cobrar con él). El nombre
  // verificado no viaja nunca, tampoco aquí.
  if (r.titular === "REVISION") return apiOk({ id: r.id, codigo: "TITULAR_EN_REVISION" }, 202);
  return apiOk({ id: r.id });
});
