import { z } from "zod";

import { mutatingRoute } from "@/server/auth/mutating-route";
import { apiError, apiOk, rateLimitKey } from "@/server/http/api";
// SOLO EL TIPO: se borra al compilar, asi que no arrastra el modulo server-only al ambito de modulo
// (la regla del despliegue sigue intacta; los VALORES se siguen importando dentro del handler).
import type { Bloqueo } from "@/server/services/participacion";
import { MARCA } from "@/config/marca";
import { frase, textosApi } from "@/server/http/textos-api";

export const dynamic = "force-dynamic";

/**
 * Emite una credencial de subida TUS PREFIRMADA para que el usuario suba su video DIRECTO a Bunny
 * (los bytes no pasan por el VPS). Pasa por `mutatingRoute` (Origin + sesion + CSRF): rechaza al
 * anonimo. Rate-limit POR USUARIO para no crear objetos en Bunny en masa (coste + huerfanos).
 *
 * Flujo: 1) crea el objeto de video en Bunny -> GUID; 2) escribe la fila `Video` en PENDING
 * (fallo por defecto = INVISIBLE; solo el servicio de confirmacion -otra rama- publica); deja rastro
 * para la limpieza de huerfanos (que se construye en su propia rama); 3) devuelve al cliente SOLO la
 * credencial de corta duracion, NUNCA la clave de API.
 */
export const POST = mutatingRoute(async (req, { user, env, prisma }) => {
  const t = await textosApi(req);

  // EMAIL VERIFICADO, como en los métodos de pago y las retiradas: subir crea un objeto en Bunny y,
  // en un reto, una participación con premio. Es la regla de `requireVerifiedUser`, leída del usuario
  // que `mutatingRoute` ya validó (no se vuelve a validar la sesión), con el mismo código. El texto es
  // el suyo («para poder subir vídeos»), como cada ruta: el del cobro hablaría de configurar el cobro.
  // Va ANTES de tocar nada: ni el reto, ni el rate-limit, ni Bunny.
  if (user.emailVerified === null) {
    return apiError("EMAIL_SIN_VERIFICAR", t("verificaTuCorreoParaSubir"), 403);
  }
  const { RATE_LIMITS, BUNNY_TUS_CREDENTIAL_TTL_SEC, CONFIRM_WAKE_KEY, CATEGORIES } =
    await import("@/config/constants");
  const { rateLimit } = await import("@/server/security/rate-limit");
  const { crearObjetoVideo, credencialSubidaTus, clienteBunnyReal } =
    await import("@/server/services/bunny");
  const { escribirEstado } = await import("@/server/services/system-state");
  const { iniciarParticipacion, puedeParticipar } = await import("@/server/services/participacion");
  const { mensajeNivelInsuficiente, NIVEL_MINIMO_ABIERTO } = await import("@/lib/nivel-reto");
  const { sanearError } = await import("@/server/observability/sanitize-error");
  const { rechazoIdentidad } = await import("@/server/http/identidad-api");

  /**
   * El rechazo, en copy HUMANO y en UN solo sitio: lo usan la guarda barata de antes de tocar Bunny y
   * la transaccion, que es la autoridad. Dos textos distintos para el mismo motivo serian dos
   * explicaciones distintas del mismo no.
   */
  const rechazo = (bloqueo: Bloqueo, nivelMinimo: string) => {
    const { motivo } = bloqueo;
    // LA IDENTIDAD (PV1): su código y su texto salen de UN sitio, el mismo que el del dinero.
    if (bloqueo.motivo === "IDENTIDAD") return rechazoIdentidad(t, bloqueo.identidad, "participar");
    if (motivo === "NIVEL") {
      return apiError("NIVEL_INSUFICIENTE", frase(t, mensajeNivelInsuficiente(nivelMinimo)), 409);
    }
    // El reto es de VIP Mythic. Copy humano: el codigo va al cuerpo para el cliente, pero lo que se
    // lee en pantalla no puede ser "SOLO_VIP".
    if (motivo === "SOLO_VIP") return apiError("SOLO_VIP", t("esteRetoEs"), 409);
    return apiError("PARTICIPACION_BLOQUEADA", t("participacionBloqueada"), 409);
  };

  // Titulo OPCIONAL (metadato del objeto en Bunny; el titulo definitivo se fija al publicar). `challengeId`
  // OPCIONAL: si viene, es una PARTICIPACION en ese reto (crea/actualiza Submission); si no, subida libre.
  const schema = z.object({
    title: z.string().trim().min(1).max(200).optional(),
    challengeId: z.string().trim().min(1).max(64).optional(),
    category: z.string().trim().min(1).max(40).optional(),
  });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) return apiError("VALIDATION", t("datosInvalidos"), 400);
  const challengeId = parsed.data.challengeId ?? null;

  // CATEGORIA: obligatoria en la subida LIBRE (sin reto) y debe ser una de las 14; en una PARTICIPACION
  // se IGNORA (la categoria es la del reto, fuente unica via Submission->Challenge).
  let categoriaLibre: string | null = null;
  if (!challengeId) {
    const cat = parsed.data.category;
    const valida = cat !== undefined && CATEGORIES.some((c) => c.key === cat);
    if (!valida) return apiError("VALIDATION", t("eligeUnaCategoria"), 400);
    categoriaLibre = cat;
  }

  // El nivel que pide el reto, SOLO para el copy del rechazo (la decision la toma el servicio leyendo
  // la fila). Vive fuera del bloque porque la transaccion de mas abajo tambien puede rechazar, y el
  // mensaje tiene que ser el mismo en los dos sitios.
  // `string` y no `ClaveNivel`: la columna es String y podria traer un valor que este codigo no
  // conozca. `nivelDeClave` ya cae a rookie en ese caso, que es el fallo seguro (dejar participar).
  let nivelMinimoReto: string = NIVEL_MINIMO_ABIERTO;

  // Si es participacion, el reto debe estar ABIERTO (PUBLISHED y sin cerrar): no se participa en un
  // borrador ni en un reto cerrado. Se valida ANTES de tocar Bunny.
  if (challengeId) {
    const reto = await prisma.challenge.findUnique({
      where: { id: challengeId },
      // `nivelMinimo` viaja en el MISMO select que ya se hacia: es una columna mas, no una consulta
      // mas. Solo se usa para el copy del rechazo; la decision la toma el servicio con la fila.
      select: { status: true, deadline: true, nivelMinimo: true },
    });
    if (!reto || reto.status !== "PUBLISHED" || reto.deadline <= new Date()) {
      return apiError("RETO_NO_DISPONIBLE", t("esteRetoNo"), 409);
    }
    nivelMinimoReto = reto.nivelMinimo;

    // ELEGIBILIDAD, ANTES DE TOCAR BUNNY. Es lo mismo que vuelve a comprobar la transaccion de abajo,
    // pero aqui la peticion se rechaza SIN haber creado nada. El orden inverso dejaba un objeto
    // HUERFANO en Bunny en CADA 409 —el usuario lo veia como una subida colgada en "uploading"— y
    // encima bloqueaba el reintento. La de abajo se queda como AUTORIDAD: entre las dos puede cambiar
    // el estado, y la unica comprobacion que no tiene carrera es la que esta dentro de la transaccion.
    const elegible = await puedeParticipar(prisma, { challengeId, userId: user.userId });
    if (!elegible.puede) return rechazo(elegible, nivelMinimoReto);
  }

  // Rate-limit por usuario, consumido ANTES de tocar Bunny (no se crean objetos en masa).
  const rlKey = `createvideo:user:${rateLimitKey(env.AUTH_SECRET, user.userId)}`;
  const rl = await rateLimit(prisma, { key: rlKey, ...RATE_LIMITS.CREATE_VIDEO_PER_USER });
  if (!rl.allowed) {
    return apiError("RATE_LIMITED", t("demasiadasSubidasPor"), 429);
  }

  const config = { libraryId: env.BUNNY_STREAM_LIBRARY_ID, apiKey: env.BUNNY_STREAM_API_KEY };
  const tituloUsuario = parsed.data.title ?? null;

  try {
    // 1. Objeto en Bunny (Bunny exige titulo no vacio; el definitivo se fija al publicar).
    const guid = await crearObjetoVideo(
      clienteBunnyReal,
      config,
      tituloUsuario ?? `Video de ${MARCA}`,
    );

    // 2. Fila Video en PENDING (status por defecto; NO se pone PUBLISHED aqui) + marca de wake del
    //    confirm, ATOMICO en una transaccion: si se crea la fila, hay marca; si algo falla, ninguna
    //    de las dos. El worker leera la marca en su tick y forzara un barrido (event-kick: colapsa el
    //    arranque en frio de la deteccion sin sondear Bunny en vacio).
    const resultado = await prisma.$transaction(async (tx) => {
      if (challengeId) {
        // Participacion: crea Video (+ Submission en primera; o Video de REEMPLAZO sin 2a Submission).
        const r = await iniciarParticipacion(tx, {
          challengeId,
          userId: user.userId,
          bunnyGuid: guid,
          title: tituloUsuario,
        });
        if (r.modo === "bloqueada") return { tipo: "bloqueada" as const, bloqueo: r };
        await escribirEstado(tx, CONFIRM_WAKE_KEY, String(Date.now()));
        return { tipo: "ok" as const, videoDbId: r.videoId, esReemplazo: r.modo === "reemplazo" };
      }
      // Subida libre: Video PENDING con su categoria propia, sin Submission.
      const v = await tx.video.create({
        data: {
          userId: user.userId,
          bunnyVideoId: guid,
          title: tituloUsuario,
          category: categoriaLibre,
        },
        select: { id: true },
      });
      await escribirEstado(tx, CONFIRM_WAKE_KEY, String(Date.now()));
      return { tipo: "ok" as const, videoDbId: v.id, esReemplazo: false };
    });

    if (resultado.tipo === "bloqueada") {
      // Solo se llega aqui si el estado cambio ENTRE la comprobacion previa y esta transaccion (un
      // moderador retirando justo en medio, o un ajuste de puntos que baje de nivel). Es raro, y
      // entonces si queda un huerfano que barre la limpieza; el caso normal ya se rechazo arriba SIN
      // crear nada en Bunny. El MOTIVO viaja desde la transaccion: el mensaje es el mismo que habria
      // dado la guarda de fuera, no uno generico.
      return rechazo(resultado.bloqueo, nivelMinimoReto);
    }

    // 3. La credencial de corta duracion (sin la clave de API) + el id de la fila Video (ADITIVO) + si
    //    es un REEMPLAZO (el cliente confirmara el swap cuando el video nuevo este PUBLISHED).
    const credencial = credencialSubidaTus(config, guid, BUNNY_TUS_CREDENTIAL_TTL_SEC);
    return apiOk({
      ...credencial,
      videoDbId: resultado.videoDbId,
      esReemplazo: resultado.esReemplazo,
    });
  } catch (e) {
    console.error("[videos/upload-credential] fallo preparando la subida:", sanearError(e));
    return apiError("UPLOAD_INIT_FAILED", t("noSePudoPreparar"), 502);
  }
});
