import "server-only";

import { MOTIVO_RECHAZO_LIBRE } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import { codificarCursorTiempo, decodificarCursorTiempo, dondeDesde } from "@/lib/cursor-tiempo";
import {
  claveReembolso,
  datosCompletosVisibles,
  devuelveDinero,
  esDevolucion,
  normalizarReferenciaPago,
  rechazoParaMostrar,
  siguientesEstados,
  transicionValida,
  validarMotivoRechazo,
  type EstadoRetirada,
} from "@/lib/retirada";
import {
  datosParaPagar,
  faltaParaCobrar,
  leerDatosCobro,
  paisYMoneda,
  type DatosCobro,
  type DatosParaPagar,
  type FaltaCobro,
} from "@/lib/datos-cobro";
import { nombreVerificadoEnUnaLinea } from "@/lib/titular-coincide";
import { descifrarDatoDePago, descifrarNombreVerificado } from "@/server/security/cifrado-pagos";

import { avisoCobroResuelto } from "@/lib/notificaciones";
import { idiomaDelDestinatario } from "@/server/email/correo";
import { enqueueEmail } from "@/server/email/send";

import { correoCobroResuelto } from "./avisos-cobro";
import { applyWallet } from "./ledger";
import { emitirAviso } from "./notificaciones";

/**
 * EL PANEL DE RETIRADAS — ver la cola y moverla de estado.
 *
 * ┌─ EL DINERO YA SALIÓ AL SOLICITAR ─────────────────────────────────────────────────────────────┐
 * │ Aprobar, poner en proceso o finalizar NO mueven saldo: son anotaciones de lo que el admin     │
 * │ está haciendo POR FUERA de RevolFlash (la transferencia la hace a mano). Lo ÚNICO que mueve   │
 * │ dinero es ir a REJECTED —rechazar, o devolver desde «en proceso» (PQA-1)—, que lo devuelve.   │
 * │ Si aprobar también moviera algo, el importe saldría dos veces del monedero y nadie lo vería   │
 * │ hasta cuadrar los libros.                                                                     │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ POR QUÉ UNA MÁQUINA DE ESTADOS Y NO UN `status = loQueDiga` ─────────────────────────────────┐
 * │ `PAID` y `REJECTED` son FINALES. Volver a rechazar una rechazada devolvería el dinero DOS     │
 * │ veces; volver a "pagar" una pagada invita a transferir otra vez. Y saltar de PENDING a PAID   │
 * │ directo se salta el único punto donde alguien mira el IBAN antes de mandar dinero. La tabla   │
 * │ de transiciones vive en `lib/retirada`, es pura y se prueba sola.                             │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */

export type RechazoTransicion =
  | "NO_EXISTE"
  | "TRANSICION_INVALIDA"
  | "MOTIVO_OBLIGATORIO"
  | "TEXTO_OBLIGATORIO"
  | "TEXTO_SOBRA"
  | "REFERENCIA_SOBRA"
  | "REFERENCIA_LARGA";

export interface ResultadoTransicion {
  ok: boolean;
  rechazo: RechazoTransicion | null;
  /** El estado en el que ha quedado (el nuevo, o el que ya tenía si se rechazó la transición). */
  estado: EstadoRetirada | null;
  /** Céntimos devueltos al monedero. 0 en todo lo que no sea rechazar. */
  devueltoCents: number;
}

/**
 * Mueve una retirada de estado.
 *
 * EL REEMBOLSO ES IDEMPOTENTE POR CONSTRUCCIÓN: su clave sale de la retirada
 * (`claveReembolso`), no del momento ni de quién pulsa. Aunque dos admins rechacen a la vez, o
 * alguien reintente, el `CREDIT` entra UNA vez. Y aunque la clave fallara, la máquina de estados
 * ya impide volver a salir de `REJECTED` — son dos cierres independientes sobre el mismo error,
 * que en dinero es lo que corresponde.
 *
 * EL ORDEN IMPORTA: primero se devuelve el dinero y DESPUÉS se marca el estado. Al revés, un fallo
 * entre medias dejaría la retirada en `REJECTED` —un estado final, del que ya no se sale— con el
 * dinero fuera del monedero y sin nadie que vuelva a intentarlo. Así, si falla el crédito, la
 * retirada se queda donde estaba y se puede volver a rechazar.
 */
export async function transicionarRetirada(
  db: PrismaClient,
  input: {
    retiradaId: string;
    adminId: string;
    hasta: EstadoRetirada;
    /** Clave de `MotivoRechazoSchema`. OBLIGATORIA al rechazar; prohibida en el resto. */
    motivo?: string | null;
    /** Solo con el motivo libre (`OTRO`): lo que el admin escribe. */
    motivoTexto?: string | null;
    /**
     * La referencia de la transferencia (PQA-1). OPCIONAL y SOLO al marcar como pagada: en otra
     * transición sería un número de pago colgando de un cobro que no se ha pagado.
     */
    referencia?: string | null;
    /** Para el enlace del correo que avisa a la persona (PQA-1). Lo pasa la ruta (`env.APP_URL`). */
    appUrl: string;
    ahora?: Date;
  },
): Promise<ResultadoTransicion> {
  const fila = await db.withdrawal.findUnique({
    where: { id: input.retiradaId },
    select: { id: true, userId: true, amountCents: true, currency: true, status: true },
  });
  if (!fila) return { ok: false, rechazo: "NO_EXISTE", estado: null, devueltoCents: 0 };

  const desde = fila.status as EstadoRetirada;
  if (!transicionValida(desde, input.hasta)) {
    return { ok: false, rechazo: "TRANSICION_INVALIDA", estado: desde, devueltoCents: 0 };
  }

  // EL MOTIVO SE VALIDA ANTES DE MOVER UN SOLO CÉNTIMO. Si se comprobara después del reembolso, un
  // "falta el motivo" habría devuelto ya el dinero: un "no se ha podido" que sí hizo algo. Probado
  // moviéndolo abajo: dos casos en rojo, los dos sobre el saldo.
  const rechazando = devuelveDinero(input.hasta);
  if (rechazando) {
    const v = validarMotivoRechazo(input.motivo, input.motivoTexto);
    if (!v.ok) return { ok: false, rechazo: v.rechazo, estado: desde, devueltoCents: 0 };
  } else if (input.motivo) {
    // Un motivo de rechazo colgando de un "aceptar" sería una razón guardada sobre un cobro que
    // siguió adelante, y la pantalla de la persona la acabaría enseñando.
    return { ok: false, rechazo: "TEXTO_SOBRA", estado: desde, devueltoCents: 0 };
  }
  const pagando = input.hasta === "PAID";
  const ref = normalizarReferenciaPago(input.referencia);
  if (!ref.ok) return { ok: false, rechazo: "REFERENCIA_LARGA", estado: desde, devueltoCents: 0 };
  if (!pagando && ref.referencia !== null) {
    return { ok: false, rechazo: "REFERENCIA_SOBRA", estado: desde, devueltoCents: 0 };
  }

  let devueltoCents = 0;
  if (devuelveDinero(input.hasta)) {
    const r = await applyWallet(db, {
      userId: fila.userId,
      // EL IMPORTE EXACTO de la retirada, ni más ni menos: devolver "lo que quedaba" o un redondeo
      // sería inventar una cifra. Lo que salió es lo que vuelve.
      amountCents: fila.amountCents,
      currency: fila.currency,
      entryType: "CREDIT",
      refType: "WITHDRAWAL_REFUND",
      refId: fila.id,
      idempotencyKey: claveReembolso(fila.id),
    });
    if (r.applied) devueltoCents = fila.amountCents;
  }

  // ┌─ EL MOTIVO VIAJA EN LA MISMA ESCRITURA QUE EL ESTADO ─────────────────────────────────────┐
  // │ Así no existe "rechazada sin razón" ni "razón sin rechazo": es un único `UPDATE`. Lo que   │
  // │ NO se hace es meter esta escritura dentro del `trasAplicar` del reembolso, aunque eso      │
  // │ parezca más atómico todavía: `trasAplicar` SOLO corre cuando el crédito se aplica, y en un │
  // │ reintento (el proceso murió entre el reembolso y el estado) la clave de idempotencia hace  │
  // │ que no se aplique — así que el estado no se escribiría NUNCA y la retirada se quedaría     │
  // │ colgada con el dinero ya devuelto. Dejándolo fuera, el reintento la termina.               │
  // └────────────────────────────────────────────────────────────────────────────────────────────┘
  // Y la guarda de la carrera: solo gana quien encuentra la fila TODAVÍA en el estado de partida.
  // Dos admins pulsando a la vez — uno "aprobar", otro "rechazar" — y solo uno escribe.
  //
  // ESTADO, TRAZA Y AVISO EN UNA TRANSACCIÓN (PQA-1): o se mueve y queda todo —la fila, su traza, el
  // aviso y el correo encolado— o no queda nada. Si el proceso muere después del reembolso, el
  // reintento encuentra la fila en su estado de partida y hace las tres cosas juntas.
  const movida = await db.$transaction(async (tx) => {
    const r = await tx.withdrawal.updateMany({
      where: { id: fila.id, status: desde },
      data: {
        status: input.hasta,
        procesadaPorId: input.adminId,
        procesadaEn: new Date(),
        ...(rechazando
          ? {
              motivoRechazo: input.motivo,
              // Solo el motivo libre guarda texto: el resto lo deja en `null` explícitamente, para
              // que un rechazo que antes fue "OTRO" y ahora es otra cosa no arrastre su frase.
              motivoRechazoTexto:
                input.motivo === MOTIVO_RECHAZO_LIBRE ? (input.motivoTexto ?? "").trim() : null,
            }
          : {}),
        ...(pagando ? { referenciaPago: ref.referencia } : {}),
      },
    });
    if (r.count === 0) return false;

    // LA TRAZA. Es dinero: quién, cuándo y de qué estado a cuál. Los DATOS DE PAGO no entran aquí —
    // un `AuditLog` se lee, se exporta y se copia; un IBAN dentro sería una fuga por la puerta de
    // atrás, y además no hace falta para auditar una transición.
    await tx.auditLog.create({
      data: {
        actorId: input.adminId,
        action: "WITHDRAWAL_TRANSITION",
        targetType: "WITHDRAWAL",
        targetId: fila.id,
        metadata: {
          desde,
          hasta: input.hasta,
          userId: fila.userId,
          amountCents: fila.amountCents,
          devueltoCents,
          // El motivo también en la traza: es la decisión que se tomó sobre el dinero de alguien.
          ...(rechazando ? { motivo: input.motivo, motivoTexto: input.motivoTexto ?? null } : {}),
          // PQA-1: si fue una DEVOLUCIÓN (la transferencia rebotó) y no un rechazo, y la referencia
          // de la transferencia al pagarla. Ninguna de las dos es un dato personal.
          ...(esDevolucion(desde, input.hasta) ? { devolucion: true } : {}),
          ...(pagando ? { referencia: ref.referencia } : {}),
        },
      },
    });

    // EL AVISO A LA PERSONA (PQA-1): solo cuando el cobro TERMINA —rechazado, devuelto o pagado—;
    // aceptar y «en proceso» son pasos internos. Campana y correo, en su idioma, uno por retirada y
    // resultado (la clave del aviso y la del correo salen de la retirada).
    const aviso = avisoDeTransicion({
      retiradaId: fila.id,
      importeCents: fila.amountCents,
      moneda: fila.currency,
      desde,
      hasta: input.hasta,
      motivo: input.motivo ?? null,
      motivoTexto: input.motivoTexto ?? null,
    });
    if (aviso) {
      await emitirAviso(tx, fila.userId, aviso);
      const persona = await tx.user.findUnique({
        where: { id: fila.userId },
        select: { email: true, idioma: true, deletedAt: true },
      });
      if (persona?.email && persona.deletedAt === null) {
        const idioma = idiomaDelDestinatario(persona.idioma);
        await enqueueEmail(
          tx,
          correoCobroResuelto(idioma, { email: persona.email, appUrl: input.appUrl }, aviso),
          {
            idempotencyKey: `cobro-resuelto:${fila.id}:${aviso.tipo}`,
            runAt: input.ahora ?? new Date(),
          },
        );
      }
    }
    return true;
  });
  if (!movida) {
    return { ok: false, rechazo: "TRANSICION_INVALIDA", estado: desde, devueltoCents };
  }

  return { ok: true, rechazo: null, estado: input.hasta, devueltoCents };
}

/** El aviso de una transición, o `null` si no termina el cobro (aceptar, «en proceso»). */
function avisoDeTransicion(e: {
  retiradaId: string;
  importeCents: number;
  moneda: string;
  desde: EstadoRetirada;
  hasta: EstadoRetirada;
  motivo: string | null;
  motivoTexto: string | null;
}) {
  const base = { retiradaId: e.retiradaId, importeCents: e.importeCents, moneda: e.moneda };
  if (e.hasta === "PAID") return avisoCobroResuelto({ ...base, resultado: "PAGADO" });
  if (e.hasta !== "REJECTED") return null;
  return avisoCobroResuelto({
    ...base,
    resultado: esDevolucion(e.desde, e.hasta) ? "DEVUELTO" : "RECHAZADO",
    motivo: rechazoParaMostrar(e.motivo, e.motivoTexto) ?? { tipo: "desconocido" },
  });
}

/**
 * EL DESTINO TAL COMO LO VE LA LISTA (PQA-1): el IBAN ENMASCARADO («ES91 ···· 1332») y el titular
 * escrito, nunca el número entero. El titular es `null` en una cuenta borrada: su nombre se fue con
 * ella. `error`: el dato no se pudo descifrar (la fila se marca y la lista sigue).
 */
/**
 * EL DESTINO EN LA LISTA (PCI · paso 5): el país del banco, la moneda de cobro y la PISTA (los cuatro
 * últimos), nunca el identificador entero. Y lo que le falta (una cuenta de antes de Wise), dicho.
 */
export type DestinoPanel =
  | {
      tipo: "banco";
      pais: string;
      /** `null` = una cuenta de antes de Wise: falta la moneda. */
      moneda: string | null;
      pista: string;
      titular: string | null;
      falta: FaltaCobro[];
    }
  | { tipo: "error" }
  /**
   * PDC: la cuenta se borró y con ella `datosPago` (a qué cuenta y a nombre de quién). Quedan la pista
   * y el país y la moneda de cobro copiados al pedirla (`null` en una de antes de Wise).
   */
  | { tipo: "borrado"; pais: string | null; moneda: string | null; pista: string };

export interface RetiradaPanel {
  id: string;
  userId: string;
  /** `null` si la cuenta está borrada (o ya no existe): se pinta «Cuenta eliminada», sin handle. */
  username: string | null;
  displayName: string | null;
  cuentaBorrada: boolean;
  amountCents: number;
  currency: string;
  estado: EstadoRetirada;
  metodo: string;
  createdAt: Date;
  /** País, moneda y pista. Los datos completos no salen por la lista: ver `datosCompletosDeRetirada`. */
  destino: DestinoPanel;
  /** ¿Se ofrece «Ver datos para pagar»? Cobro vivo y cuenta existente (`datosCompletosVisibles`). */
  datosCompletosDisponibles: boolean;
  /** La referencia de la transferencia que escribió el admin al pagarla (PQA-1); `null` si no hay. */
  referenciaPago: string | null;
  /** A dónde se puede ir desde aquí, para pintar SOLO los botones que existen. */
  siguientes: readonly EstadoRetirada[];
  /**
   * EL TITULAR COMPROBADO (PV4): contra qué verificación de identidad se comprobó al pedirla, cuándo se
   * decidió esa verificación y el nombre del documento. `nombre` solo si esa verificación sigue siendo
   * la aprobada de la cuenta (es el único nombre que guardamos); `null` si es de una anterior. Toda la
   * propiedad es `null` si se pidió sin comprobar (la puerta apagada, o antes de la PV4).
   */
  titular: { verificadaEn: Date; nombre: string | null } | null;
}

export interface PaginaRetiradasPanel {
  items: RetiradaPanel[];
  /** Cursor de la página siguiente; `null` = no hay más. */
  proximoCursor: string | null;
}

/** Tope duro por página. El panel no elige cuánto se le sirve, y "sin tope" no es una opción. */
const PANEL_LIMITE = 25;

/**
 * LA COLA DEL PANEL, con los datos de pago DESCIFRADOS y POR PÁGINAS.
 *
 * Es el único sitio del producto donde un IBAN vuelve a estar en claro, y es a propósito: el admin
 * no puede hacer la transferencia sin verlo. Lo que NO ocurre en ningún punto es que se escriban en
 * un log — ni aquí, ni en el `AuditLog`, ni en el error si el descifrado falla.
 *
 * ┌─ ANTES ERA `take: 100`, QUE NO ES PAGINAR: ES UN TOPE CIEGO ──────────────────────────────────┐
 * │ Con 101 solicitudes, la 101 no existía para el admin y nada lo decía. Ahora es KEYSET, como el │
 * │ resto de las listas del producto: `(createdAt, id) < (t, i)`. Y keyset y no OFFSET porque esta │
 * │ lista CAMBIA mientras se lee —entra una solicitud nueva por arriba cada vez que alguien pide   │
 * │ un cobro—, que es justo cuando un `OFFSET` repite una fila o se salta otra.                    │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * EL FILTRO POR ESTADO NO ES ADORNO: lo que el admin viene a hacer es despachar PENDIENTES, y en una
 * cola con historia las pendientes acaban debajo de cien pagadas. Filtrada, la consulta además
 * recorre el índice `[status, createdAt, id]` de una pasada.
 *
 * UN DATO QUE NO SE PUEDE DESCIFRAR NO TUMBA LA LISTA. Puede pasar si el secreto rota mal: se marca
 * la fila y se sigue, porque el admin necesita ver el RESTO de la cola igual. Lo que no se hace es
 * enseñar un hueco silencioso.
 */
export async function listarRetiradas(
  db: PrismaClient,
  opts: { estado?: EstadoRetirada; cursor?: string | null; limite?: number } = {},
): Promise<PaginaRetiradasPanel> {
  const limite = Math.min(Math.max(1, Math.floor(opts.limite ?? PANEL_LIMITE)), PANEL_LIMITE);
  const desde = decodificarCursorTiempo(opts.cursor);

  const filas = await db.withdrawal.findMany({
    where: {
      ...(opts.estado ? { status: opts.estado } : {}),
      ...dondeDesde(desde),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // Una de más: así se sabe si hay página siguiente sin un `count` aparte.
    take: limite + 1,
    select: {
      id: true,
      userId: true,
      amountCents: true,
      currency: true,
      status: true,
      metodo: true,
      datosPago: true,
      pista: true,
      paisCobro: true,
      monedaCobro: true,
      createdAt: true,
      referenciaPago: true,
      verificacionId: true,
      verificacion: { select: { decididaEn: true, estadoEn: true } },
    },
  });

  const hayMas = filas.length > limite;
  const pagina = hayMas ? filas.slice(0, limite) : filas;
  const ultima = pagina[pagina.length - 1];

  const usuarios = await db.user.findMany({
    where: { id: { in: pagina.map((f) => f.userId) } },
    select: {
      id: true,
      username: true,
      displayName: true,
      deletedAt: true,
      identidadAprobadaId: true,
      nombreVerificadoCifrado: true,
    },
  });
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  // El nombre del documento, solo para el admin (uno de los tres sitios que lo descifran, ver
  // `tests/titular-censo`); sin él o sin poder descifrarlo, no se inventa.
  const nombreDe = (cifrado: string | null): string | null => {
    if (!cifrado) return null;
    try {
      return nombreVerificadoEnUnaLinea(descifrarNombreVerificado(cifrado));
    } catch {
      return null;
    }
  };

  const items = pagina.map((f): RetiradaPanel => {
    const u = porId.get(f.userId);
    // Borrada (`deletedAt`) o una fila que ya no existe: lo mismo para el panel.
    const cuentaBorrada = !u || u.deletedAt !== null;
    const estado = f.status as EstadoRetirada;
    // SE DESCIFRA para el país de un IBAN antiguo, el titular y lo que falta; el identificador entero
    // muere aquí. Lo que sale es la `pista` (los cuatro últimos), la misma que ve la persona.
    const datos = f.datosPago === null ? null : leerDestino(f.datosPago);
    const destino: DestinoPanel =
      f.datosPago === null
        ? { tipo: "borrado", pais: f.paisCobro, moneda: f.monedaCobro, pista: f.pista }
        : datos
          ? {
              tipo: "banco",
              ...paisYMoneda(datos),
              pista: f.pista,
              titular: cuentaBorrada ? null : datos.titular,
              falta: faltaParaCobrar(datos),
            }
          : { tipo: "error" };
    return {
      id: f.id,
      userId: f.userId,
      username: cuentaBorrada ? null : u.username,
      displayName: cuentaBorrada ? null : u.displayName,
      cuentaBorrada,
      amountCents: f.amountCents,
      currency: f.currency,
      estado,
      metodo: f.metodo,
      createdAt: f.createdAt,
      destino,
      datosCompletosDisponibles: datos !== null && datosCompletosVisibles(estado, cuentaBorrada),
      referenciaPago: f.referenciaPago,
      siguientes: siguientesEstados(estado),
      titular:
        f.verificacionId && f.verificacion
          ? {
              verificadaEn: f.verificacion.decididaEn ?? f.verificacion.estadoEn,
              nombre:
                !cuentaBorrada && u.identidadAprobadaId === f.verificacionId
                  ? nombreDe(u.nombreVerificadoCifrado)
                  : null,
            }
          : null,
    };
  });

  return {
    items,
    proximoCursor:
      hayMas && ultima
        ? codificarCursorTiempo({ creadoMs: ultima.createdAt.getTime(), id: ultima.id })
        : null,
  };
}

/**
 * El destino descifrado, o `null` si no se puede (secreto rotado mal, fila corrupta). Sin detalle del
 * error y sin el valor: lo que falló ya se sabe porque la fila sale marcada.
 */
function leerDestino(datosPago: string): DatosCobro | null {
  try {
    // Las dos formas (`leerDatosCobro`): el IBAN de antes o la cuenta de Wise (PCI).
    return leerDatosCobro(descifrarDatoDePago(datosPago));
  } catch {
    return null;
  }
}

export type ResultadoDatosCompletos =
  | {
      estado: "hecho";
      datos: DatosParaPagar;
      /** Lo que se paga: el importe solicitado, en su moneda (dólares). Wise convierte. */
      importeCents: number;
      currency: string;
    }
  | { estado: "rechazado"; motivo: "NO_EXISTE" | "NO_DISPONIBLE" | "ILEGIBLE" };

/**
 * LOS DATOS COMPLETOS DE UNA RETIRADA, con rastro (PQA-1 para el IBAN; la PCI lo generaliza a todo lo
 * que pide Wise: la moneda de destino, el tipo de cuenta, sus campos, el titular, la dirección y el
 * importe). El patrón de `emailDeCuenta`.
 *
 * La app le dice a la persona que «el equipo solo ve sus datos al procesar un cobro suyo», y esta es la
 * función que hace verdad esa frase: solo con el cobro VIVO y la cuenta existente
 * (`datosCompletosVisibles`), y cada vez que se pide queda una fila `WITHDRAWAL_IBAN_VIEW` (el nombre
 * de siempre: la misma traza para lo mismo) con quién y de quién. Se lee y se anota en la MISMA
 * transacción, y la anotación va ANTES de devolver: si falla, revierte y nadie se lleva nada. Ningún
 * dato de la cuenta entra en la traza (solo el `userId`, como el resto de la auditoría del panel).
 *
 * Una pagada, una rechazada o la de una cuenta borrada dicen `NO_DISPONIBLE`, nunca los datos.
 */
export async function datosCompletosDeRetirada(
  db: PrismaClient,
  entrada: { actorId: string; retiradaId: string },
): Promise<ResultadoDatosCompletos> {
  return db.$transaction(async (tx): Promise<ResultadoDatosCompletos> => {
    const fila = await tx.withdrawal.findUnique({
      where: { id: entrada.retiradaId },
      select: {
        id: true,
        userId: true,
        status: true,
        datosPago: true,
        amountCents: true,
        currency: true,
      },
    });
    if (!fila) return { estado: "rechazado", motivo: "NO_EXISTE" };
    const cuenta = await tx.user.findUnique({
      where: { id: fila.userId },
      select: { deletedAt: true },
    });
    const cuentaBorrada = !cuenta || cuenta.deletedAt !== null;
    if (!datosCompletosVisibles(fila.status as EstadoRetirada, cuentaBorrada)) {
      return { estado: "rechazado", motivo: "NO_DISPONIBLE" };
    }
    // PDC: sin `datosPago` solo queda una cuenta borrada, y para ella ya se respondió NO_DISPONIBLE.
    if (fila.datosPago === null) return { estado: "rechazado", motivo: "NO_DISPONIBLE" };
    const datos = leerDestino(fila.datosPago);
    if (!datos) return { estado: "rechazado", motivo: "ILEGIBLE" };

    await tx.auditLog.create({
      data: {
        actorId: entrada.actorId,
        action: "WITHDRAWAL_IBAN_VIEW",
        targetType: "WITHDRAWAL",
        targetId: fila.id,
        metadata: { userId: fila.userId },
      },
    });
    return {
      estado: "hecho",
      datos: datosParaPagar(datos),
      importeCents: fila.amountCents,
      currency: fila.currency,
    };
  });
}
