/**
 * PARTICIPACIÓN en un reto (Fase 2 · 2b). Reglas del dominio, todas server-only. La pieza delicada es
 * el REEMPLAZO robusto: como el `@@unique([challengeId,userId])` sólo admite UNA Submission por
 * usuario y reto, un reemplazo NO crea una segunda Submission; crea un Video con `reemplazaSubmissionId`
 * apuntando a la participación viva, y sólo cuando ese Video está PUBLISHED se hace el SWAP (repunta la
 * Submission al nuevo Video, marca el viejo REMOVED + encola su borrado en Bunny, limpia el puntero).
 * Si el nuevo falla, la vieja sigue intacta. El swap lo dispara el CLIENTE (rápido) o el WORKER (red de
 * seguridad: reemplazo abandonado); ambos usan `completarReemplazo`, idempotente.
 */
import "server-only";

import { type MotivoIdentidad, SELECT_IDENTIDAD } from "@/lib/identidad-verificada";
import { puedeParticiparPorNivel } from "@/lib/nivel-reto";
import type { Db } from "@/server/db/types";
import type { PrismaClient } from "@/generated/prisma/client";
import type { EleccionRetirada } from "@/lib/motivo-retirada";
import { avisoParticipacionRetirada } from "@/lib/notificaciones";

import { emitirAviso } from "./notificaciones";

export type ModoParticipacion = "primera" | "reemplazo" | "bloqueada";

/**
 * POR QUÉ no se puede participar. Unión cerrada, no `string`: quien llama tiene que traducirla a copy
 * humano, y un motivo nuevo sin su mensaje no compila en vez de salir en pantalla como un código.
 *
 *  - `MODERACION`: un admin retiró la participación. Es definitivo.
 *  - `NIVEL`: el reto pide un nivel que el usuario todavía no alcanza. Se arregla jugando.
 *  - `SOLO_VIP`: el reto es exclusivo de VIP Mythic. Se arregla suscribiéndose.
 *  - `IDENTIDAD`: la puerta de identidad (PV1) no lo habilita. Lleva SU motivo (`identidad`): sin
 *    verificar, menor o verificación no disponible, que se dicen distinto.
 */
export type MotivoBloqueo = "MODERACION" | "NIVEL" | "SOLO_VIP" | "IDENTIDAD";

/** Un bloqueo, con el detalle de la identidad cuando es ella la que bloquea. */
export type Bloqueo =
  | { motivo: Exclude<MotivoBloqueo, "IDENTIDAD"> }
  | { motivo: "IDENTIDAD"; identidad: MotivoIdentidad };

export type ResultadoIniciar =
  | { modo: "primera" | "reemplazo"; videoId: string; submissionId: string }
  | ({ modo: "bloqueada" } & Bloqueo);

/**
 * LAS PUERTAS DEL RETO, en UN solo sitio y leyendo ellas mismas lo que necesitan.
 *
 * Que no reciba los datos de quien llama es deliberado. `puedeParticipar` e `iniciarParticipacion`
 * tienen que comprobar EXACTAMENTE lo mismo —ya se separaron una vez, y el síntoma fue un objeto
 * huérfano en Bunny por cada rechazo— y la forma barata de garantizarlo es que las dos llamen aquí en
 * vez de que cada una reúna sus datos.
 *
 * ┌─ SON DOS PUERTAS Y SE COMPONEN: NIVEL **Y** VIP ────────────────────────────────────────────┐
 * │ El nivel se gana jugando (sale de los puntos) y el VIP se paga (sale de una suscripción que  │
 * │ caduca): son ejes ortogonales, así que un reto puede pedir los dos y entonces se exigen los  │
 * │ dos. Por eso esto devuelve el MOTIVO y no un booleano — quien rechaza tiene que poder decir  │
 * │ cuál de las dos cosas falta.                                                                  │
 * │                                                                                               │
 * │ EL NIVEL SE MIRA PRIMERO, y no es indiferente: a quien le faltan las DOS cosas se le dice la  │
 * │ que NO cuesta dinero. Al revés, le pediríamos que pagara una suscripción para encontrarse,    │
 * │ nada más pagar, con una segunda pared que ya estaba ahí.                                      │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SER VIP LO DECIDE EL CHOKEPOINT (`esVipActivoDe` -> `esVipActivo`), nunca una columna: lo que hay
 * guardado es hasta cuándo está pagado, y quien compara esa fecha con el reloj es una sola función.
 * Un `esVip` booleano en `User` se quedaría pegado y regalaría retos exclusivos para siempre.
 *
 * ┌─ LA IDENTIDAD VA LA ÚLTIMA (PV1) ───────────────────────────────────────────────────────────────┐
 * │ La decide `puedeParticiparPorIdentidad` (la misma función pura que la del dinero), con las       │
 * │ columnas de `User` en el MISMO `select` de siempre: cero consultas nuevas. Va DESPUÉS de nivel y │
 * │ VIP a propósito: a quien le falta nivel no se le pide verificarse primero —cada verificación nos │
 * │ cuesta, y se la haríamos hacer para encontrarse luego con la pared del nivel—.                    │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
async function motivoDeBloqueoDelReto(
  db: Db,
  entrada: { challengeId: string; userId: string },
): Promise<Bloqueo | null> {
  const [reto, usuario] = await Promise.all([
    db.challenge.findUnique({
      where: { id: entrada.challengeId },
      select: { nivelMinimo: true, soloVip: true },
    }),
    db.user.findUnique({
      where: { id: entrada.userId },
      select: { pointsBalance: true, ...SELECT_IDENTIDAD },
    }),
  ]);
  // Si falta cualquiera de los dos, NO se bloquea: el reto inexistente ya lo rechaza quien llama, y
  // vetar por un dato que no se pudo leer sería inventarse un motivo.
  if (!reto || !usuario) return null;

  if (!puedeParticiparPorNivel(usuario.pointsBalance, reto.nivelMinimo)) return { motivo: "NIVEL" };

  if (reto.soloVip) {
    // Import dinámico y SOLO si el reto es exclusivo: la inmensa mayoría no lo son, y así esto no
    // añade una consulta a la suscripción en cada subida del producto entero.
    const { esVipActivoDe } = await import("./vip");
    if (!(await esVipActivoDe(db, entrada.userId))) return { motivo: "SOLO_VIP" };
  }

  const { puedeParticiparPorIdentidad } = await import("@/server/identidad-verificada");
  const identidad = puedeParticiparPorIdentidad(usuario);
  if (!identidad.participa) return { motivo: "IDENTIDAD", identidad: identidad.motivo };

  return null;
}

/**
 * Decide y crea la fila para una participación, DENTRO de la transacción de `upload-credential` (que ya
 * creó el objeto en Bunny y pasa aquí su `bunnyGuid`). Casos, según la participación existente del
 * usuario en el reto:
 *  - ninguna                        -> PRIMERA: crea Video(PENDING) + Submission(PENDING).
 *  - retirada por MODERACIÓN        -> BLOQUEADA: un admin la retiró; no se re-participa.
 *  - retirada por el DUEÑO          -> hueco liberable: borra la Submission vieja y crea fresca.
 *  - existe, Video FAILED           -> hueco INVÁLIDO: igual que arriba (la subida nunca se procesó).
 *  - existe, Video PUBLISHED/PENDING -> REEMPLAZO: crea SÓLO el Video con `reemplazaSubmissionId` = esa
 *    Submission (sin 2ª Submission; respeta el unique). El swap se completa cuando el Video esté PUBLISHED.
 *
 * ┌─ EL BLOQUEO SE DECIDE POR `retiradaMotivo`, NUNCA POR EL ESTADO DEL VÍDEO ──────────────────────┐
 * │ Antes se miraba `video.status === "REMOVED"`, y a REMOVED se llega por DOS caminos con            │
 * │ consecuencias opuestas: lo retiró un admin (debe bloquear) o el propio dueño borró su vídeo (no   │
 * │ debe). Como el status no los distingue, borrar TU vídeo te vetaba del reto para siempre, con un   │
 * │ mensaje que además mentía. Bloqueó una verificación en producción.                                │
 * │ Ahora la única fuente es `retiradaMotivo`: o hay un motivo explícito, o no está retirada.         │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export async function iniciarParticipacion(
  tx: Db,
  entrada: { challengeId: string; userId: string; bunnyGuid: string; title: string | null },
): Promise<ResultadoIniciar> {
  const { challengeId, userId, bunnyGuid, title } = entrada;

  const existente = await tx.submission.findUnique({
    where: { challengeId_userId: { challengeId, userId } },
    select: { id: true, retiradaMotivo: true, video: { select: { status: true } } },
  });

  const crearPrimera = async (): Promise<ResultadoIniciar> => {
    const v = await tx.video.create({
      data: { userId, bunnyVideoId: bunnyGuid, title },
      select: { id: true },
    });
    const s = await tx.submission.create({
      data: { challengeId, userId, videoId: v.id },
      select: { id: true },
    });
    return { modo: "primera", videoId: v.id, submissionId: s.id };
  };

  // MODERACIÓN: el bloqueo definitivo, y se comprueba con el campo explícito. Va PRIMERO porque es el
  // más específico: a quien retiró un admin no se le dice "sube de nivel", que sería una promesa falsa.
  if (existente?.retiradaMotivo === "MODERACION")
    return { modo: "bloqueada", motivo: "MODERACION" };

  // NIVEL y SOLO VIP: la autoridad está AQUÍ, dentro de la transacción, no en la guarda barata de
  // fuera. El cliente puede no pintar el candado, o pintarlo y que alguien llame al endpoint igual
  // —y en un reto exclusivo eso es exactamente lo que alguien intentará—.
  const bloqueo = await motivoDeBloqueoDelReto(tx, { challengeId, userId });
  if (bloqueo) return { modo: "bloqueada", ...bloqueo };

  if (!existente) return crearPrimera();

  const estado = existente.video.status;

  // PARTICIPACIÓN VIVA: hay algo que reemplazar.
  if (estado === "PUBLISHED" || estado === "PENDING") {
    const v = await tx.video.create({
      data: { userId, bunnyVideoId: bunnyGuid, title, reemplazaSubmissionId: existente.id },
      select: { id: true },
    });
    return { modo: "reemplazo", videoId: v.id, submissionId: existente.id };
  }

  // TODO LO DEMÁS es un hueco LIBERABLE: se borra la Submission vieja (libera el `unique`) y se
  // empieza de cero. El Video queda; su objeto en Bunny lo barre la limpieza de huérfanos.
  //
  // ┌─ POR QUÉ AQUÍ NO PUEDE HABER UN `return bloqueada` ──────────────────────────────────────────┐
  // │ Lo había, y vetaba a gente que no había hecho nada. Un borrado del dueño ANTERIOR a que        │
  // │ existiera `retiradaMotivo` dejó filas con motivo NULL y vídeo REMOVED: no eran MODERACION, ni  │
  // │ DUENO, ni FAILED, ni publicables, así que caían aquí y quedaban bloqueadas para siempre. El     │
  // │ backfill no las podía arreglar porque de esas filas no consta que hubiera moderación — y no     │
  // │ constaba porque NO la hubo.                                                                    │
  // │                                                                                                │
  // │ Desde que la moderación es un campo EXPLÍCITO, un estado de vídeo por sí solo NO puede ser un   │
  // │ veto: si nadie moderó, no hay nada que vetar. Lo mismo vale para REJECTED (que hoy no lo        │
  // │ escribe ningún camino) y para cualquier estado futuro. Así el estado inválido —"bloqueado sin   │
  // │ que conste moderación"— deja de ser representable.                                             │
  // └────────────────────────────────────────────────────────────────────────────────────────────────┘
  await tx.submission.delete({ where: { id: existente.id } });
  return crearPrimera();
}

/**
 * ¿PUEDE este usuario participar en este reto? Consulta de SOLO LECTURA, sin efectos.
 *
 * Existe para poder rechazar ANTES de crear el objeto en Bunny. El orden era el inverso —se creaba el
 * objeto y luego se comprobaba la regla—, así que CADA petición rechazada dejaba un huérfano en Bunny
 * que el usuario veía como una subida colgada en "uploading".
 *
 * NO sustituye a la comprobación de `iniciarParticipacion`: esta es una guarda barata y de fuera de la
 * transacción, y entre las dos puede cambiar el estado. La decisión con autoridad sigue siendo la de
 * dentro de la transacción; esta solo evita el objeto huérfano en el caso normal.
 */
export async function puedeParticipar(
  db: Db,
  entrada: { challengeId: string; userId: string },
): Promise<{ puede: true } | ({ puede: false } & Bloqueo)> {
  const existente = await db.submission.findUnique({
    where: { challengeId_userId: entrada },
    select: { retiradaMotivo: true },
  });
  // MISMA regla, EXACTAMENTE, que `iniciarParticipacion`, y en el MISMO orden. Cuando las dos no
  // coincidían, esta dejaba pasar y la otra bloqueaba — así que la petición creaba el objeto en Bunny
  // y ERA la transacción la que la rechazaba: volvía el huérfano que esta guarda existe para evitar.
  // Por eso ya no mira el estado del vídeo, y por eso la puerta de nivel la resuelven las dos con la
  // misma función en vez de cada una por su cuenta.
  if (existente?.retiradaMotivo === "MODERACION") return { puede: false, motivo: "MODERACION" };
  const bloqueo = await motivoDeBloqueoDelReto(db, entrada);
  if (bloqueo) return { puede: false, ...bloqueo };
  return { puede: true };
}

/**
 * Completa el SWAP de un reemplazo cuyo Video nuevo YA está PUBLISHED. IDEMPOTENTE y seguro: sólo actúa
 * si el Video existe, está PUBLISHED y aún tiene `reemplazaSubmissionId`. En una transacción: repunta la
 * Submission objetivo al Video nuevo (status PUBLISHED), limpia el puntero, y marca el Video VIEJO
 * REMOVED + encola `BUNNY_DELETE_VIDEO` (destruir el reemplazado es correcto: lo pide el propio dueño).
 * Lo llaman el endpoint del cliente (rápido) y el worker (red de seguridad). Devuelve si hizo el swap.
 */
export async function completarReemplazo(
  db: PrismaClient,
  nuevoVideoId: string,
): Promise<{ hecho: boolean }> {
  return db.$transaction(async (tx) => {
    const nuevo = await tx.video.findUnique({
      where: { id: nuevoVideoId },
      select: { id: true, status: true, reemplazaSubmissionId: true },
    });
    if (!nuevo || nuevo.status !== "PUBLISHED" || !nuevo.reemplazaSubmissionId) {
      return { hecho: false };
    }

    const sub = await tx.submission.findUnique({
      where: { id: nuevo.reemplazaSubmissionId },
      select: { id: true, videoId: true },
    });
    if (!sub) {
      // La Submission objetivo desapareció: limpia el puntero para no reintentar en bucle.
      await tx.video.update({ where: { id: nuevo.id }, data: { reemplazaSubmissionId: null } });
      return { hecho: false };
    }

    const viejoVideoId = sub.videoId;
    // Idempotencia: si ya está repuntada a este Video, sólo limpia el puntero.
    if (viejoVideoId === nuevo.id) {
      await tx.video.update({ where: { id: nuevo.id }, data: { reemplazaSubmissionId: null } });
      return { hecho: true };
    }

    // Repunta la Submission al Video nuevo (PUBLISHED) y limpia el puntero del reemplazo.
    await tx.submission.update({
      where: { id: sub.id },
      data: { videoId: nuevo.id, status: "PUBLISHED" },
    });
    await tx.video.update({ where: { id: nuevo.id }, data: { reemplazaSubmissionId: null } });

    // RESET DE VOTOS, en ESTA MISMA transacción. Los votos son del VÍDEO que la comunidad vio, no de
    // la participación como etiqueta: si cambias el vídeo, empiezas de cero. Heredarlos permitiría
    // acumular votos con un vídeo y luego cambiarlo por otro. Va dentro de la transacción del swap a
    // propósito: fuera, un fallo entre medias dejaría el vídeo nuevo con los votos del viejo.
    const { resetearVotosDeParticipacion } = await import("./votes");
    await resetearVotosDeParticipacion(tx, sub.id);

    // Marca el Video VIEJO REMOVED (si no lo estaba) y encola su borrado en Bunny (idempotente por key).
    const viejo = await tx.video.findUnique({
      where: { id: viejoVideoId },
      select: { status: true, bunnyVideoId: true },
    });
    if (viejo && viejo.status !== "REMOVED") {
      await tx.video.update({ where: { id: viejoVideoId }, data: { status: "REMOVED" } });
      await tx.job.create({
        data: {
          type: "BUNNY_DELETE_VIDEO",
          payload: { bunnyVideoId: viejo.bunnyVideoId },
          runAt: new Date(),
          idempotencyKey: `bunny:delete:${viejo.bunnyVideoId}`,
        },
      });
    }

    return { hecho: true };
  });
}

/**
 * RETIRAR una participación (moderación reactiva del ADMIN, Fase 2 · 2e). Marca la Submission Y su Video
 * como REMOVED -> desaparece del reto, del feed y del perfil (todos filtran REMOVED). Diferencia CLAVE
 * con el borrado del dueño: NO encola `BUNNY_DELETE_VIDEO`. El objeto en Bunny se CONSERVA (evidencia /
 * preservación de contenido): el barrido de huérfanos ya conserva los REMOVED. Retirar = OCULTAR, no
 * destruir. IDEMPOTENTE (guardas `status != REMOVED`). Devuelve si existía la participación.
 */
export async function retirarParticipacion(
  db: PrismaClient,
  submissionId: string,
  /** Lo que eligió quien modera (PQA-2). La ruta del panel lo exige; `null` solo desde código. */
  eleccion: EleccionRetirada | null = null,
): Promise<{ retirada: boolean }> {
  return db.$transaction(async (tx) => retirarParticipacionEnTx(tx, submissionId, eleccion));
}

/**
 * EL NÚCLEO de retirar una participación, DENTRO de la transacción de quien llama. Existe para que la
 * COLA DE MODERACIÓN pueda cerrar las denuncias del objeto en la MISMA transacción que la retirada: si
 * se hicieran aparte, un fallo entre medias dejaría el contenido retirado con sus denuncias aún
 * abiertas (o al revés). La lógica NO se duplica: `retirarParticipacion` es esto con su transacción.
 */
export async function retirarParticipacionEnTx(
  tx: Db,
  submissionId: string,
  /**
   * El motivo para el AVISO a la persona, tal como lo ELIGIÓ quien modera en la confirmación (PQA-2):
   * un motivo del catálogo y, con «Otro», su texto opcional. Antes se deducía de las denuncias (PQA-1)
   * y desde la lista del panel no había ninguno; ahora las dos puertas lo piden. `null` = sin motivo.
   */
  eleccion: EleccionRetirada | null = null,
): Promise<{ retirada: boolean }> {
  const sub = await tx.submission.findUnique({
    where: { id: submissionId },
    select: {
      videoId: true,
      userId: true,
      challenge: { select: { title: true, publicCode: true, slug: true } },
    },
  });
  if (!sub) return { retirada: false };
  // El MOTIVO se graba junto al estado: es lo que hace que el bloqueo posterior sea cierto y no una
  // deducción. Sin esto, esta retirada sería indistinguible de que el dueño borrara su vídeo.
  const cambio = await tx.submission.updateMany({
    where: { id: submissionId, status: { not: "REMOVED" } },
    data: { status: "REMOVED", retiradaMotivo: "MODERACION", retiradaEn: new Date() },
  });
  // EL AVISO (PQA-1), solo si de verdad se retiró ahora: repetir la retirada no avisa otra vez (y la
  // clave del aviso, la participación, tampoco lo dejaría). En la MISMA transacción que la retirada.
  if (cambio.count > 0) {
    // Si ya la habían retirado y RESTAURADO antes (PQA-2), el aviso de aquella retirada sigue en la
    // campana y la clave única callaría este: se quita el viejo y se escribe el de ahora.
    await tx.notification.deleteMany({
      where: {
        userId: sub.userId,
        tipo: "PARTICIPACION_RETIRADA",
        refType: "SUBMISSION",
        refId: submissionId,
      },
    });
    await emitirAviso(
      tx,
      sub.userId,
      avisoParticipacionRetirada({
        submissionId,
        reto: {
          titulo: sub.challenge.title,
          codigo: sub.challenge.publicCode,
          slug: sub.challenge.slug,
        },
        motivo: eleccion?.motivo ?? null,
        nota: eleccion?.nota ?? null,
      }),
    );
  }
  // El Video tambien REMOVED (quita del feed/perfil). NO se encola borrado en Bunny: se preserva.
  await tx.video.updateMany({
    where: { id: sub.videoId, status: { not: "REMOVED" } },
    data: { status: "REMOVED" },
  });
  return { retirada: true };
}

/**
 * LEVANTAR el bloqueo de moderación de una participación (ADMIN). Es el INVERSO de
 * `retirarParticipacion`, y hasta ahora no existía: una retirada no tenía vuelta atrás, así que un
 * error de moderación —o un caso que se revisa y se acepta— vetaba al usuario de ese reto para
 * siempre, sin más arreglo que tocar la base de datos a mano.
 *
 * NO republica nada. La participación retirada SIGUE retirada y su vídeo no vuelve al feed: lo único
 * que se levanta es el VETO a volver a participar. Republicar contenido que un moderador retiró es
 * otra decisión, y mucho más delicada; esto solo devuelve al usuario el derecho a intentarlo con un
 * vídeo nuevo.
 *
 * Se hace BORRANDO la Submission retirada, no poniendo su motivo a `null`: mientras exista ocupa el
 * `@@unique([challengeId, userId])` y el usuario no podría crear una nueva. Es la misma vía que ya
 * usa `iniciarParticipacion` para liberar el hueco de una subida fallida.
 *
 * IDEMPOTENTE: desbloquear dos veces no falla. Devuelve si había algo que desbloquear.
 */
export async function desbloquearParticipacion(
  db: PrismaClient,
  submissionId: string,
): Promise<{ desbloqueada: boolean }> {
  return db.$transaction(async (tx) => {
    const sub = await tx.submission.findUnique({
      where: { id: submissionId },
      select: { id: true, retiradaMotivo: true },
    });
    // Solo se levanta un bloqueo de MODERACIÓN. Una participación VIVA no se toca (borrarla sería
    // destruir contenido publicado), y una retirada por el DUEÑO no bloquea nada que levantar.
    if (!sub || sub.retiradaMotivo !== "MODERACION") return { desbloqueada: false };

    // Los votos de una participación retirada no valen para nada, y `Vote` no tiene FK (no hay
    // cascada): se limpian aquí para no dejar filas apuntando a una submission que ya no existe.
    const { resetearVotosDeParticipacion } = await import("./votes");
    await resetearVotosDeParticipacion(tx, sub.id);
    await tx.submission.delete({ where: { id: sub.id } });
    return { desbloqueada: true };
  });
}
/**
 * Se llama JUSTO tras publicar un Video (confirmación del worker). Si el Video es un REEMPLAZO
 * (`reemplazaSubmissionId` seteado) -> completa el swap (red de seguridad ante un cliente que se fue).
 * Si es una PRIMERA participación (tiene Submission propia en PENDING) -> publica esa Submission
 * (Video PUBLISHED + Submission PUBLISHED = visible). Un Video libre no hace nada. Idempotente.
 */
export async function publicarParticipacionSiProcede(
  db: PrismaClient,
  videoId: string,
): Promise<void> {
  const v = await db.video.findUnique({
    where: { id: videoId },
    select: { reemplazaSubmissionId: true },
  });
  if (v?.reemplazaSubmissionId) {
    await completarReemplazo(db, videoId);
    return;
  }
  // Primera participación: publica su Submission si sigue PENDING (no pisa una REMOVED por moderación)
  // Y SI SU RETO SIGUE ABIERTO. Lo segundo es un invariante de la Fase 4: el cierre computa las
  // participaciones publicadas en su instante, así que un vídeo que termina de codificar DESPUÉS no
  // puede aparecer como participación de un reto ya cerrado — quedaría listado entre las de un reto
  // cuyo resultado ya está congelado, sin haber entrado nunca en el cómputo. La condición se pone en
  // el `where` (no en un `if` previo) para que no haya ventana entre comprobar y escribir.
  await db.submission.updateMany({
    where: { videoId, status: "PENDING", challenge: { is: { closedAt: null } } },
    data: { status: "PUBLISHED" },
  });
}
