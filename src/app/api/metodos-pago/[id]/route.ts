import { z } from "zod";

import {
  leerCuerpoMetodoPago,
  MENSAJE_METODO_PAGO,
  mensajeRechazoCuenta,
} from "@/lib/metodo-pago-cuerpo";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";
import { frase, idiomaDeFormatoDeLaApi, textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

const ParamsSchema = z.object({ id: z.string().min(1).max(191) });

/**
 * PUT /api/metodos-pago/[id] — SUSTITUYE un método guardado por otro.
 *
 * No es "editar un campo": los datos no vuelven del servidor ni para su dueño, así que cambiar un
 * método es volver a escribirlo entero. Lo que esta ruta garantiza es que el cambio sea ATÓMICO —el
 * servicio borra y crea en una transacción—, para que un fallo a mitad no deje a nadie sin método
 * con el IBAN ya tecleado. Ver `reemplazarMetodoPago`.
 *
 * NO TOCA UNA SOLICITUD EN CURSO: la retirada se quedó con su propia copia cifrada al pedirse.
 */
export const PUT = mutatingRoute<{ params: Promise<{ id: string }> }>(
  async (req, { prisma }, { params }) => {
    const t = await textosApi(req);
    const { AuthError, requireVerifiedUser } = await import("@/server/auth/rbac");
    const { reemplazarMetodoPago } = await import("@/server/services/metodos-pago");

    let userId: string;
    try {
      userId = (await requireVerifiedUser()).userId;
    } catch (e) {
      if (e instanceof AuthError) {
        return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoAntesDe"), 403);
      }
      throw e;
    }

    const parsed = ParamsSchema.safeParse(await params);
    if (!parsed.success) return apiError("NOT_FOUND", t("eseMetodoYa"), 404);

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

    const r = await reemplazarMetodoPago(prisma, {
      userId,
      metodoId: parsed.data.id,
      cuenta: cuenta.datos,
    });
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
  },
);

/**
 * DELETE /api/metodos-pago/[id] — borra un método de cobro guardado.
 *
 * NO TOCA LAS SOLICITUDES EN CURSO. Cada retirada se quedó con una COPIA cifrada de los datos al
 * pedirse, así que borrar el método no deja un pago pendiente sin saber a dónde iba. Es justo la
 * razón de que la retirada copie en vez de apuntar.
 *
 * RESPONDE LO MISMO exista o no, y sea tuyo o no: la autorización va en el `where` del borrado
 * (`borrarMetodoPago`), así que nadie averigua por la respuesta si el método de otra persona
 * existe. Es el mismo criterio que el 404 de un vídeo ajeno.
 *
 * EMAIL VERIFICADO, como configurarlo: es la misma barrera antifraude.
 */
export const DELETE = mutatingRoute<{ params: Promise<{ id: string }> }>(
  async (_req, { prisma }, { params }) => {
    const t = await textosApi(_req);
    const { AuthError, requireVerifiedUser } = await import("@/server/auth/rbac");
    const { borrarMetodoPago } = await import("@/server/services/metodos-pago");

    let userId: string;
    try {
      userId = (await requireVerifiedUser()).userId;
    } catch (e) {
      if (e instanceof AuthError) {
        return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoAntesDe"), 403);
      }
      throw e;
    }

    const parsed = ParamsSchema.safeParse(await params);
    if (!parsed.success) return apiError("NOT_FOUND", t("eseMetodoYa"), 404);

    await borrarMetodoPago(prisma, { userId, metodoId: parsed.data.id });
    return apiOk({ ok: true });
  },
);
