/**
 * SINCRONIZAR UNA VERIFICACIÓN CON DIDIT (PV2) — server-only. El handler del job
 * `VERIFICACION_SINCRONIZAR` y el barrido que lo encola cuando un aviso se pierde.
 *
 * ┌─ APLICA LO QUE DICE EL GET, NUNCA EL EVENTO ───────────────────────────────────────────────────┐
 * │ El job no sabe qué evento lo encoló: lee la decisión de Didit EN ESE MOMENTO y aplica eso. Un     │
 * │ «Declined» viejo que llega tarde, con Didit ya en «Approved», deja la fila APROBADA. Y nunca se   │
 * │ baja de estado: una fila ya borrada en Didit (`purgadaEn`) no se vuelve a tocar, y una aprobación │
 * │ más antigua no pisa a una más nueva.                                                              │
 * └──────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * «PROCESAR Y PURGAR» (decisión del 4 dic): en cuanto hay un resultado que no va a cambiar, la sesión
 * se BORRA en Didit (documento, fotos, cara). Lo que NO se purga: «In Review» (la revisa una persona en
 * la consola), «Resubmitted» (no debería darse: se avisa) y una aprobación sin nombre o sin fecha de
 * nacimiento (es configuración NUESTRA del workflow, que hay que arreglar; se avisa y falla cerrada).
 *
 * El job es idempotente de verdad (GET + escrituras condicionadas + DELETE con el 404 como hecho), así
 * que el reaper lo REENCOLA.
 */
import "server-only";

import {
  type EstadoVerificacion,
  VERIFICACION_RECONCILIACION_CADENCIA_MS,
  VERIFICACION_REVISION_CADA_MS,
  VERIFICACION_SESION_EXPIRA_S,
  VERIFICACION_SIN_DECISION_MS,
} from "@/config/constants";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { avisoDocumentoDuplicado } from "@/lib/notificaciones";
import { serializarNombreVerificado } from "@/lib/titular-coincide";
import { intentosDeVerificacion } from "@/lib/verificacion-intentos";
import type { Db } from "@/server/db/types";
import { cifrarNombreVerificado, huellasDocumento } from "@/server/security/cifrado-pagos";
import { revalidarTitulares } from "@/server/titular-verificado";

import {
  type ClienteDidit,
  type ConfigDidit,
  type DecisionDidit,
  DiditClaveRechazada,
  DiditEnInforme,
  DiditNoExiste,
} from "./didit";
import { reclamarHuellaDocumento } from "./huella-documento";
import { emitirAviso } from "./notificaciones";
import { avisarResultadoIdentidad } from "./verificacion-resultado";
import { TIPO_JOB_VERIFICACION } from "./verificacion-webhook";

const anomalia = (sessionId: string, que: string) =>
  console.error(`[verificacion] ANOMALÍA en la sesión ${sessionId}: ${que}`);

/** Escribe en la fila SOLO si no está purgada (una fila borrada en Didit ya no cambia). */
async function actualizarFila(
  db: PrismaClient,
  id: string,
  data: Prisma.VerificacionIdentidadUpdateManyMutationInput,
): Promise<void> {
  await db.verificacionIdentidad.updateMany({ where: { id, purgadaEn: null }, data });
}

/**
 * LA APROBACIÓN, Y SU ÚNICO ESCRITOR. Es la única función que escribe `identidadAprobadaId`,
 * `identidadAprobadaEntorno` y `nombreVerificadoCifrado` (lo vigila `tests/verificacion-escritores`),
 * y las escribe JUNTAS, en una transacción con `User` bloqueado:
 *  - la fila se lee con `where: { id, userId }`: una fila de OTRA persona no aprueba a nadie;
 *  - solo si no había aprobación, o esta fila es más reciente (`creadaEn`) que la aprobada: una
 *    aprobación vieja que se sincroniza tarde no pisa a una nueva.
 * La fila queda APROBADA y decidida en cualquier caso (es lo que dijo Didit).
 *
 * EL AVISO Y EL CORREO (PV3) salen AQUÍ, en la misma transacción y SOLO si se aplica: una aprobación
 * más antigua que no se aplica no avisa. Una vez por fila (ver `verificacion-resultado`).
 *
 * ┌─ UNA PERSONA, UNA CUENTA VIVA (PDC, 16 dic) ─────────────────────────────────────────────────────┐
 * │ Lo PRIMERO, con `User` ya bloqueado y antes de cualquier otra lectura, se reclama la HUELLA del   │
 * │ documento (`reclamarHuellaDocumento`: el UNIQUE de `huellaViva` decide, sin carreras). Si es de  │
 * │ OTRA cuenta viva, esta NO queda habilitada: `identidadDuplicadaEn`, nada de la aprobación en      │
 * │ `User` (ni el id, ni el nombre), el aviso a la persona (con {soporte}) y otro a cada admin. Si es │
 * │ suya, se aplica como siempre y se quita una `identidadDuplicadaEn` anterior (se ha verificado con │
 * │ un documento que sí es suyo). La fila queda APROBADA en los dos casos: es lo que dijo Didit.      │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export async function aplicarAprobacion(
  db: PrismaClient,
  entrada: {
    verificacionId: string;
    userId: string;
    nombre: { nombre: string; apellidos: string };
    /** `huellasDocumento(...)` del documento aprobado (PDC): la actual primero. */
    huellasDocumento: readonly [string, ...string[]];
    /** Para los enlaces del correo del resultado. */
    appUrl: string;
    ahora: Date;
  },
): Promise<{ aplicada: boolean; duplicada?: true }> {
  // Se cifra ANTES de la transacción: dentro solo van las escrituras. Nombre y apellidos POR SEPARADO
  // (PV4): la comparación con el titular del IBAN los necesita así, y una concatenación no se puede
  // volver a partir sin adivinar dónde acaba el nombre.
  const nombreCifrado = cifrarNombreVerificado(serializarNombreVerificado(entrada.nombre));
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${entrada.userId} FOR UPDATE`;
    // Que la fila sea de esta persona se comprueba con una lectura BLOQUEANTE: aún no puede haber una
    // lectura normal antes de reclamar la huella (ver `huella-documento`).
    const propia = await tx.$queryRaw<{ id: string }[]>`
      SELECT \`id\` FROM \`VerificacionIdentidad\`
      WHERE \`id\` = ${entrada.verificacionId} AND \`userId\` = ${entrada.userId} FOR UPDATE`;
    if (!propia[0]) return { aplicada: false };
    const huella = await reclamarHuellaDocumento(tx, {
      userId: entrada.userId,
      huellas: entrada.huellasDocumento,
      verificacionId: entrada.verificacionId,
      ahora: entrada.ahora,
    });
    const fila = await tx.verificacionIdentidad.findFirst({
      where: { id: entrada.verificacionId, userId: entrada.userId },
      select: { id: true, entorno: true, creadaEn: true, decididaEn: true },
    });
    if (!fila) return { aplicada: false };
    await tx.verificacionIdentidad.updateMany({
      where: { id: fila.id, purgadaEn: null },
      data: {
        estado: "APROBADA",
        estadoEn: entrada.ahora,
        ...(fila.decididaEn ? {} : { decididaEn: entrada.ahora }),
      },
    });
    if (huella.estado === "OTRA_VIVA") {
      await tx.user.updateMany({
        where: { id: entrada.userId, identidadDuplicadaEn: null },
        data: { identidadDuplicadaEn: entrada.ahora },
      });
      await avisarResultadoIdentidad(tx, {
        verificacionId: fila.id,
        userId: entrada.userId,
        resultado: { tipo: "DUPLICADA" },
        appUrl: entrada.appUrl,
        ahora: entrada.ahora,
      });
      await avisarEquipoDocumentoDuplicado(tx, fila.id);
      return { aplicada: false, duplicada: true };
    }
    const u = await tx.user.findUnique({
      where: { id: entrada.userId },
      select: { identidadAprobadaId: true },
    });
    if (u?.identidadAprobadaId && u.identidadAprobadaId !== fila.id) {
      const actual = await tx.verificacionIdentidad.findUnique({
        where: { id: u.identidadAprobadaId },
        select: { creadaEn: true },
      });
      if (actual && actual.creadaEn.getTime() > fila.creadaEn.getTime()) return { aplicada: false };
    }
    await tx.user.update({
      where: { id: entrada.userId },
      data: {
        identidadAprobadaId: fila.id,
        identidadAprobadaEntorno: fila.entorno,
        nombreVerificadoCifrado: nombreCifrado,
        // Verificada con un documento que SÍ es suyo: un bloqueo por documento duplicado ya no aplica.
        identidadDuplicadaEn: null,
      },
    });
    // PV4 · E: los métodos de pago de la persona, recomparados con el nombre NUEVO en esta misma
    // transacción (con `User` bloqueado). Los de antes de la PV4 se resuelven así solos.
    await revalidarTitulares(tx, {
      userId: entrada.userId,
      verificacionId: fila.id,
      nombre: entrada.nombre,
      ahora: entrada.ahora,
    });
    await avisarResultadoIdentidad(tx, {
      verificacionId: fila.id,
      userId: entrada.userId,
      resultado: { tipo: "APROBADA" },
      appUrl: entrada.appUrl,
      ahora: entrada.ahora,
    });
    return { aplicada: true };
  });
}

/**
 * PDC: a cada ADMIN (la sección de verificaciones es suya), un aviso por verificación. Como el del
 * contenido auto-oculto: sin tope (es el equipo, no crece con el uso) y una sola vez por cuenta gracias
 * al UNIQUE de `Notification`. En la MISMA transacción que el bloqueo.
 */
async function avisarEquipoDocumentoDuplicado(tx: Db, verificacionId: string): Promise<void> {
  const admins = await tx.user.findMany({
    where: { role: "ADMIN", deletedAt: null, bannedAt: null },
    select: { id: true },
  });
  for (const a of admins) await emitirAviso(tx, a.id, avisoDocumentoDuplicado(verificacionId));
}

/**
 * APROBADO EN DIDIT PERO MENOR según la fecha de nacimiento del documento: bloqueo definitivo. Se apunta
 * cuándo se supo (si no estaba ya) y NADA de la aprobación en `User`: ni el id, ni el nombre. Y el aviso
 * en la campana (PV3, solo campana: sin correo), en la misma transacción.
 */
async function marcarMenor(
  db: PrismaClient,
  entrada: { verificacionId: string; userId: string; appUrl: string; ahora: Date },
): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.user.updateMany({
      where: { id: entrada.userId, identidadMenorEn: null },
      data: { identidadMenorEn: entrada.ahora },
    });
    await tx.verificacionIdentidad.updateMany({
      where: { id: entrada.verificacionId, userId: entrada.userId, purgadaEn: null },
      data: { estado: "APROBADA", estadoEn: entrada.ahora, decididaEn: entrada.ahora },
    });
    await avisarResultadoIdentidad(tx, { ...entrada, resultado: { tipo: "MENOR" } });
  });
}

/**
 * RECHAZADA: la fila decidida y, si es la TRANSICIÓN (no lo estaba ya), el aviso y el correo (PV3), en
 * la misma transacción. Con o sin intentos se cuenta con las filas de la persona DESPUÉS de esta.
 */
async function marcarRechazada(
  db: PrismaClient,
  fila: { id: string; userId: string; estado: string; decididaEn: Date | null },
  entrada: { appUrl: string; ahora: Date },
): Promise<void> {
  await db.$transaction(async (tx) => {
    const r = await tx.verificacionIdentidad.updateMany({
      where: { id: fila.id, purgadaEn: null },
      data: {
        estado: "RECHAZADA",
        estadoEn: entrada.ahora,
        ...(fila.decididaEn ? {} : { decididaEn: entrada.ahora }),
      },
    });
    if (r.count === 0 || fila.estado === "RECHAZADA") return;
    const filas = await tx.verificacionIdentidad.findMany({
      where: { userId: fila.userId },
      select: { estado: true, creadaEn: true },
    });
    await avisarResultadoIdentidad(tx, {
      verificacionId: fila.id,
      userId: fila.userId,
      resultado: {
        tipo: "RECHAZADA",
        conIntentos: intentosDeVerificacion(filas, entrada.ahora).restantes > 0,
      },
      appUrl: entrada.appUrl,
      ahora: entrada.ahora,
    });
  });
}

/** Borra la sesión en Didit y lo apunta. Un 409 (informe regulatorio) se avisa y NO se marca. */
async function purgar(
  db: PrismaClient,
  deps: { cliente: ClienteDidit; config: ConfigDidit },
  fila: { id: string; diditSessionId: string },
  ahora: Date,
): Promise<void> {
  try {
    await deps.cliente.borrarSesion(deps.config, fila.diditSessionId);
  } catch (e) {
    if (e instanceof DiditEnInforme) {
      // Didit no la borra mientras forme parte de un informe regulatorio: se avisa, y el barrido lo
      // volverá a intentar (no se marca como borrada, porque no lo está).
      anomalia(fila.diditSessionId, "está en un informe regulatorio (409): no se ha podido borrar");
      return;
    }
    throw e;
  }
  await db.verificacionIdentidad.updateMany({
    where: { id: fila.id, purgadaEn: null },
    data: { purgadaEn: ahora },
  });
}

export interface DepsSincronizar {
  cliente: ClienteDidit;
  config: ConfigDidit;
  /** `APP_URL`, para los enlaces del correo del resultado (PV3). */
  appUrl: string;
}

/** El handler del job: lee la decisión de Didit y aplica lo que diga. Lanza si hay que reintentar. */
export async function sincronizarVerificacion(
  db: PrismaClient,
  deps: DepsSincronizar,
  verificacionId: string,
  ahora: Date,
): Promise<void> {
  const fila = await db.verificacionIdentidad.findUnique({
    where: { id: verificacionId },
    select: {
      id: true,
      userId: true,
      diditSessionId: true,
      entorno: true,
      estado: true,
      decididaEn: true,
      purgadaEn: true,
      user: { select: { deletedAt: true } },
    },
  });
  // Una fila ya borrada en Didit no cambia nunca más.
  if (!fila || fila.purgadaEn) return;

  // CADA EJECUCIÓN QUEDA APUNTADA, salga como salga (con cambios, sin ellos, por una anomalía o
  // lanzando): es lo que hace rotar al barrido de reconciliación. Va AL PRINCIPIO para que ninguna
  // salida temprana se la salte.
  await db.verificacionIdentidad.updateMany({
    where: { id: fila.id, purgadaEn: null },
    data: { sincronizadaEn: ahora },
  });

  // LA CUENTA SE BORRÓ: se borra la sesión en Didit y se apunta; en `User` no se escribe nada.
  if (fila.user.deletedAt) {
    await purgar(db, deps, fila, ahora);
    return;
  }
  // Una sesión de otro entorno no se lee con estas claves: se deja como está.
  if (fila.entorno !== deps.config.entorno) {
    anomalia(fila.diditSessionId, "es de otro entorno de Didit");
    return;
  }

  let d: DecisionDidit;
  try {
    d = await deps.cliente.leerDecision(deps.config, fila.diditSessionId, ahora);
  } catch (e) {
    if (e instanceof DiditNoExiste) {
      // Didit ya no la tiene (caducó y se borró, o la borró alguien): caducada, y nada que purgar.
      await actualizarFila(db, fila.id, { estado: "CADUCADA", estadoEn: ahora, purgadaEn: ahora });
      return;
    }
    if (e instanceof DiditClaveRechazada) {
      console.error("[verificacion] clave de Didit rechazada: revisa DIDIT_API_KEY y sus permisos");
    }
    throw e;
  }

  if ((d.entorno !== null && d.entorno !== fila.entorno) || d.vendorData !== fila.userId) {
    anomalia(fila.diditSessionId, "la decisión es de otro entorno o de otra cuenta");
    return;
  }

  const decidida = (estado: EstadoVerificacion) => ({
    estado,
    estadoEn: ahora,
    ...(fila.decididaEn ? {} : { decididaEn: ahora }),
  });

  switch (d.estado) {
    case "APROBADA": {
      if (d.mayorDeEdad === false) {
        await marcarMenor(db, {
          verificacionId: fila.id,
          userId: fila.userId,
          appUrl: deps.appUrl,
          ahora,
        });
        anomalia(fila.diditSessionId, "aprobada, pero menor de edad según el documento");
        await purgar(db, deps, fila, ahora);
        return;
      }
      if (!d.nombre || d.mayorDeEdad === null) {
        // FALLA CERRADA: sin nombre o sin fecha no se habilita, y no se purga (hay que poder mirarla).
        anomalia(fila.diditSessionId, "aprobada sin nombre o sin fecha de nacimiento (workflow)");
        return;
      }
      // PDC: la HUELLA del documento, calculada AQUÍ y ANTES de purgar (después Didit ya no lo tiene).
      // El número, el tipo y el país no pasan de esta línea: solo la huella. Sin documento con forma,
      // FALLA CERRADA como sin nombre: no se habilita y no se purga.
      const huellas = d.documento ? huellasDocumento(d.documento) : null;
      if (!huellas) {
        anomalia(fila.diditSessionId, "aprobada sin número, tipo o país del documento (workflow)");
        return;
      }
      await aplicarAprobacion(db, {
        verificacionId: fila.id,
        userId: fila.userId,
        nombre: d.nombre,
        huellasDocumento: huellas,
        appUrl: deps.appUrl,
        ahora,
      });
      await purgar(db, deps, fila, ahora);
      return;
    }
    case "RECHAZADA":
      await marcarRechazada(db, fila, { appUrl: deps.appUrl, ahora });
      await purgar(db, deps, fila, ahora);
      return;
    case "EN_REVISION":
      // La revisa una persona en la consola de Didit: NO se purga.
      await actualizarFila(db, fila.id, decidida("EN_REVISION"));
      return;
    case "REENVIADA":
      // No debería pasar (la regla es aprobar o rechazar, nunca pedir que se repita): no se purga.
      await actualizarFila(db, fila.id, { estado: "REENVIADA", estadoEn: ahora });
      anomalia(fila.diditSessionId, "Didit pidió repetir la verificación (Resubmit)");
      return;
    case "CADUCADA":
    case "ABANDONADA":
      // No cuentan como intento. Se purga: un abandono puede tener imágenes.
      await actualizarFila(db, fila.id, { estado: d.estado, estadoEn: ahora });
      await purgar(db, deps, fila, ahora);
      return;
    case "DOCUMENTO_CADUCADO":
      // Sin efecto en `User`: la verificación no caduca (decisión del 4 dic).
      await actualizarFila(db, fila.id, { estado: "DOCUMENTO_CADUCADO", estadoEn: ahora });
      return;
    case "CREADA":
    case "EN_CURSO":
      if (fila.estado !== d.estado) {
        await actualizarFila(db, fila.id, { estado: d.estado, estadoEn: ahora });
      }
      return;
  }
}

/**
 * EL BARRIDO DE RECONCILIACIÓN: encola una sincronización para lo que se haya quedado atascado.
 *
 * ┌─ CADA CATEGORÍA CON SU CUPO, Y ROTANDO ─────────────────────────────────────────────────────────┐
 * │ Cada categoría coge hasta `lote` filas por su cuenta (nada de juntarlas y cortar: 50 atascadas no │
 * │ pueden dejar sin turno a las demás). Dentro de cada una, primero las que nunca se han             │
 * │ sincronizado y luego las que llevan más tiempo sin, y solo las que no se han sincronizado dentro  │
 * │ de SU cadencia (`sincronizadaEn`, que escribe el job en cada ejecución):                          │
 * │  · sin decisión (más de 30 min): cada `VERIFICACION_RECONCILIACION_CADENCIA_MS`;                  │
 * │  · sin decisión y más vieja que la caducidad de la sesión + 1 h (Didit ya debería haberla        │
 * │    caducado: es una anomalía): cada `VERIFICACION_REVISION_CADA_MS`;                              │
 * │  · en revisión o reenviada: cada `VERIFICACION_REVISION_CADA_MS`;                                 │
 * │  · decidida sin borrar en Didit: cada `VERIFICACION_RECONCILIACION_CADENCIA_MS`.                  │
 * └───────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * La clave lleva el TRAMO de tiempo de su cadencia: una misma fila se encola como mucho una vez por
 * tramo, aunque el barrido pase dos veces.
 */
export async function reconciliarVerificaciones(
  db: PrismaClient,
  opciones: { ahora: Date; lote: number },
): Promise<{ encolados: number }> {
  const { ahora, lote } = opciones;
  const t = ahora.getTime();
  const tramo = Math.floor(t / VERIFICACION_RECONCILIACION_CADENCIA_MS);
  const tramoRevision = Math.floor(t / VERIFICACION_REVISION_CADA_MS);
  const sinDecisionDesde = new Date(t - VERIFICACION_SIN_DECISION_MS);
  const anomalaDesde = new Date(t - (VERIFICACION_SESION_EXPIRA_S * 1000 + 60 * 60 * 1000));

  /** Las de `donde`, sin borrar, no sincronizadas desde hace `cadaMs`, por turno. */
  const turno = (donde: Prisma.VerificacionIdentidadWhereInput, cadaMs: number) =>
    db.verificacionIdentidad.findMany({
      where: {
        ...donde,
        purgadaEn: null,
        OR: [{ sincronizadaEn: null }, { sincronizadaEn: { lt: new Date(t - cadaMs) } }],
      },
      select: { id: true },
      // `asc` pone primero los NULL en MariaDB: las que nunca se han sincronizado van delante.
      orderBy: [{ sincronizadaEn: "asc" }, { creadaEn: "asc" }],
      take: lote,
    });

  const [sinDecision, anomalas, enRevision, sinPurgar] = await Promise.all([
    turno(
      {
        estado: { in: ["CREADA", "EN_CURSO"] },
        creadaEn: { lt: sinDecisionDesde, gte: anomalaDesde },
      },
      VERIFICACION_RECONCILIACION_CADENCIA_MS,
    ),
    turno(
      { estado: { in: ["CREADA", "EN_CURSO"] }, creadaEn: { lt: anomalaDesde } },
      VERIFICACION_REVISION_CADA_MS,
    ),
    turno({ estado: { in: ["EN_REVISION", "REENVIADA"] } }, VERIFICACION_REVISION_CADA_MS),
    turno(
      { estado: { in: ["APROBADA", "RECHAZADA", "CADUCADA", "ABANDONADA"] } },
      VERIFICACION_RECONCILIACION_CADENCIA_MS,
    ),
  ]);

  const claves = [
    ...sinDecision.map((f) => ({ id: f.id, clave: `verif-recon:${f.id}:${tramo}` })),
    ...anomalas.map((f) => ({ id: f.id, clave: `verif-revision:${f.id}:${tramoRevision}` })),
    ...enRevision.map((f) => ({ id: f.id, clave: `verif-revision:${f.id}:${tramoRevision}` })),
    ...sinPurgar.map((f) => ({ id: f.id, clave: `verif-recon:${f.id}:${tramo}` })),
  ];

  let encolados = 0;
  for (const { id, clave } of claves) {
    try {
      await db.job.create({
        data: {
          type: TIPO_JOB_VERIFICACION,
          payload: { verificacionId: id },
          runAt: ahora,
          idempotencyKey: clave,
        },
      });
      encolados += 1;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
  }
  return { encolados };
}
