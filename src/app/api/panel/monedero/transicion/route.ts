import { z } from "zod";

import { AJUSTE_NOTA_MAX } from "@/config/constants";
import { MotivoRechazoSchema } from "@/config/esquemas";
import { REFERENCIA_PAGO_MAX } from "@/lib/retirada";
import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * El cuerpo: QUÉ retirada y A DÓNDE va. QUIÉN la mueve NO viene aquí — sale de la sesión, así que
 * nadie puede firmar una transición a nombre de otro admin.
 *
 * El estado destino se acota a la unión cerrada: un `status` libre dejaría escribir cualquier cosa
 * en la columna y la máquina de estados pasaría a ser una sugerencia.
 */
const CuerpoSchema = z.object({
  retiradaId: z.string().min(1).max(191),
  hasta: z.enum(["APPROVED", "PROCESSING", "PAID", "REJECTED"]),
  // El MOTIVO del rechazo. Opcional en el esquema y OBLIGATORIO en el servicio, a propósito: quien
  // decide si hace falta es la transición (solo al rechazar), y esa regla vive en un sitio.
  motivo: MotivoRechazoSchema.optional(),
  motivoTexto: z.string().trim().max(AJUSTE_NOTA_MAX).optional(),
  // PQA-1: la referencia de la transferencia, OPCIONAL y solo al marcar como pagada (lo decide el
  // servicio). El tope del esquema es el de la columna: más larga es un 400, no un recorte en silencio.
  referencia: z.string().trim().max(REFERENCIA_PAGO_MAX).optional(),
});

/** El copy del rechazo. Lo que el admin puede hacer algo con, nunca el código. */
const MENSAJE: Record<string, string> = {
  NO_EXISTE: "Esa retirada ya no está.",
  TRANSICION_INVALIDA:
    "Esa retirada ya no está en ese estado. Recarga la lista para ver dónde está ahora.",
  MOTIVO_OBLIGATORIO: "Elige por qué la rechazas: se lo vamos a enseñar a la persona.",
  TEXTO_OBLIGATORIO: "Has elegido «Otro»: escribe el motivo, que es lo que va a leer.",
  TEXTO_SOBRA: "Un motivo de rechazo solo tiene sentido al rechazar.",
  REFERENCIA_SOBRA: "La referencia de la transferencia solo se escribe al marcarla como pagada.",
  REFERENCIA_LARGA: `La referencia puede tener como mucho ${REFERENCIA_PAGO_MAX} caracteres.`,
};

/**
 * POST /api/panel/monedero/transicion — mueve una retirada por su máquina de estados.
 *
 * EL ROL SE DERIVA DE `secciones.ts` (`rolDeRuta`), como en el resto del panel: no hay un "ADMIN"
 * escrito aquí que pueda discrepar de lo que dice la navegación. Es dinero, así que es del
 * administrador y un moderador no pasa.
 *
 * NO HACE FALTA CLAVE DE INTENCIÓN. La máquina de estados ya hace idempotente el doble clic: la
 * segunda vez, la retirada ya no está en el estado de partida y la transición se rechaza. Y el
 * reembolso, además, lleva su propia clave derivada de la retirada.
 *
 * LOS DATOS DE PAGO NO VUELVEN EN LA RESPUESTA. El panel ya los tiene de la lista; repetirlos aquí
 * sería un sitio más por el que viaja un IBAN, a cambio de nada.
 */
export const POST = mutatingRoute(async (req, { prisma, env }) => {
  const { requireRole } = await import("@/server/auth/rbac");
  const { rolDeRuta } = await import("@/app/panel/secciones");
  const { getCurrentUser } = await import("@/server/auth/current-user");
  const { transicionarRetirada } = await import("@/server/services/retirada-admin");

  try {
    await requireRole(rolDeRuta("/panel/monedero"));
  } catch {
    return apiError("FORBIDDEN", "No tienes permiso para gestionar retiradas.", 403);
  }
  const admin = await getCurrentUser();
  if (!admin) return apiError("FORBIDDEN", "No tienes permiso para gestionar retiradas.", 403);

  const cuerpo = CuerpoSchema.safeParse(await req.json().catch(() => null));
  if (!cuerpo.success) return apiError("INVALID_BODY", "Falta la retirada o el estado.", 400);

  const r = await transicionarRetirada(prisma, {
    retiradaId: cuerpo.data.retiradaId,
    adminId: admin.userId,
    hasta: cuerpo.data.hasta,
    motivo: cuerpo.data.motivo ?? null,
    motivoTexto: cuerpo.data.motivoTexto ?? null,
    referencia: cuerpo.data.referencia ?? null,
    // PQA-1: para el enlace del correo que avisa a la persona. Por petición, nunca en el módulo.
    appUrl: env.APP_URL,
    ahora: new Date(),
  });

  if (!r.ok) {
    const mensaje = MENSAJE[r.rechazo ?? ""] ?? "No hemos podido mover esa retirada.";
    // 409 y no 400: el cuerpo era válido; lo que no cuadra es el ESTADO de la retirada.
    return apiError(r.rechazo ?? "RECHAZO", mensaje, 409);
  }

  // CUÁNTO se devolvió, para poder confirmárselo a quien lo hizo: "rechazada" sin número no dice si
  // el dinero volvió al monedero, que es justo lo que importa de rechazar.
  return apiOk({ estado: r.estado, devueltoCents: r.devueltoCents });
});
