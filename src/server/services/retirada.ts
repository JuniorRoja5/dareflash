import "server-only";

import { randomUUID } from "node:crypto";

import { DEFAULT_CURRENCY } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import { codificarCursorTiempo, decodificarCursorTiempo, dondeDesde } from "@/lib/cursor-tiempo";
import {
  FILA_SIN_IDENTIDAD,
  type MotivoIdentidad,
  SELECT_IDENTIDAD,
} from "@/lib/identidad-verificada";
import { metodoCobrable } from "@/lib/titular-coincide";
import { configIdentidad, puedeCobrar } from "@/server/identidad-verificada";
import {
  claveRetirada,
  evaluarImporte,
  rechazoParaMostrar,
  type RechazoImporte,
  type RechazoParaMostrar,
} from "@/lib/retirada";

import { applyWallet, LedgerError } from "./ledger";
import { tieneDescuadreAbierto } from "./reconciliacion-saldos";

/**
 * SOLICITAR UNA RETIRADA. El dinero sale del monedero EN ESTE MISMO INSTANTE.
 *
 * ┌─ POR QUÉ SE DEBITA AL PEDIR Y NO AL PAGAR ────────────────────────────────────────────────────┐
 * │ La alternativa —dejar el saldo intacto hasta que el admin transfiera— crea un estado en el    │
 * │ que el dinero está pedido Y disponible a la vez. Ese estado se puede pedir otra vez: dos      │
 * │ solicitudes de 50 € con 50 € de saldo, las dos "válidas", y alguien paga 100 €. Debitar al    │
 * │ pedir cierra esa puerta sin un solo `if`: el segundo intento se queda sin saldo él solo.      │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─ LA FILA Y EL DÉBITO VAN JUNTOS O NO VA NINGUNO ──────────────────────────────────────────────┐
 * │ La `Withdrawal` se inserta dentro de `trasAplicar`, o sea en la MISMA transacción del ledger  │
 * │ y con el `User` todavía bloqueado. Si fueran dos pasos, un fallo entre medias dejaría una de  │
 * │ dos ruinas: dinero debitado sin ninguna retirada que lo explique —la persona pierde el saldo  │
 * │ y no hay a qué agarrarse—, o una retirada sin débito, que se paga con dinero que sigue en el  │
 * │ monedero. Las dos son descuadres de dinero, que aquí no son bugs menores.                     │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SALE EL IMPORTE SOLICITADO, NO MENOS. Las comisiones del banco reducen lo que LLEGA, no lo que
 * sale: así los libros cuadran en lo pedido y la comisión queda entre el banco y quien cobra. Aquí
 * no se resta nada ni se estima nada — estimar una comisión sería inventar una cifra de dinero.
 *
 * EL DESTINO YA NO SE TECLEA AQUÍ: se elige un método GUARDADO y la retirada se queda con una COPIA
 * cifrada de sus datos. Por eso este camino ya no cifra nada —solo copia un blob que ya lo está—, y
 * por eso no comprueba `PAGOS_SECRET`: la puerta del cifrado está donde se GUARDA el método, que es
 * donde el dato entra en claro. Ver `metodos-pago`.
 */

export type RechazoRetiradaMotivo =
  | RechazoImporte
  | "METODO_NO_EXISTE"
  | "USUARIO_NO_EXISTE"
  /** La puerta de identidad (PV1): el motivo va en `identidad`. */
  | "IDENTIDAD"
  /**
   * PDC: el documento con el que se verificó ya está verificado en OTRA cuenta viva. Lo decide la misma
   * puerta (`puedeCobrar`), dentro de la transacción y con `User` bloqueado, como `IDENTIDAD`; tiene
   * motivo propio porque no se arregla verificándose, sino hablando con soporte.
   */
  | "DOCUMENTO_EN_OTRA_CUENTA"
  /**
   * El titular del método no está comprobado contra la identidad verificada de AHORA (PV4): sin
   * comprobar, de una aprobación antigua o pendiente de revisión.
   */
  | "TITULAR_SIN_COMPROBAR"
  /**
   * Un método de antes de Wise (PCI): sin moneda de cobro ni dirección. Sigue guardado, pero no se
   * paga a él hasta que la persona lo complete (`moneda` NULL es la marca de la migración).
   */
  | "METODO_INCOMPLETO"
  /**
   * La reconciliación diaria (PRC) ha confirmado un descuadre en un saldo de esta persona y sigue
   * abierto: no se le deja sacar dinero hasta que vuelva a cuadrar.
   */
  | "SALDO_EN_REVISION";

/** El nombre de siempre, para quien ya lo importaba. */
export type RechazoRetirada = RechazoRetiradaMotivo;

export interface ResultadoSolicitud {
  ok: boolean;
  /** `null` si salió bien. */
  rechazo: RechazoRetiradaMotivo | null;
  /** Solo con `rechazo: "IDENTIDAD"`: por qué la puerta no deja cobrar. */
  identidad?: MotivoIdentidad;
  /** La retirada creada, o la que ya existía si el envío estaba repetido. */
  retiradaId: string | null;
  /** false cuando la clave ya se había usado: el doble envío no cobra dos veces. */
  creada: boolean;
  saldoCents: number;
}

export async function solicitarRetirada(
  db: PrismaClient,
  input: {
    userId: string;
    importeCents: number;
    /** Un método YA GUARDADO de esta persona. Los datos no se vuelven a teclear. */
    metodoPagoId: string;
    /** Del formulario (uuid). Dos envíos del mismo intento comparten clave y debitan una vez. */
    clave: string;
    /** Inyectable para los tests; en producción lo genera esta función. */
    retiradaId?: string;
  },
): Promise<ResultadoSolicitud> {
  const retiradaId = input.retiradaId ?? randomUUID();
  const idempotencyKey = claveRetirada(input.userId, input.clave);

  // ┌─ TODO LO QUE DECIDE, DENTRO DE LA TRANSACCIÓN DEL DÉBITO (PV4 · D) ───────────────────────────┐
  // │ El método, la identidad y el titular se leen y se deciden en `antesDeAplicar`, con el `User`   │
  // │ YA BLOQUEADO: el mismo cerrojo que toman la aprobación de identidad (que revalida los          │
  // │ titulares), el panel que aprueba o rechaza un titular, el que desliga un IBAN y el que guarda  │
  // │ un método. Comprobado fuera, entre la comprobación y el débito cabía una aprobación nueva con   │
  // │ otro nombre, o un admin que rechaza ese titular, y se pagaría a una cuenta que ya no vale.      │
  // │ Son las MISMAS dos lecturas de antes (el método y la fila de `User`), solo que dentro: cero    │
  // │ consultas nuevas.                                                                              │
  // └────────────────────────────────────────────────────────────────────────────────────────────────┘
  let elegido: {
    metodo: string;
    datosPago: string;
    pista: string;
    pais: string | null;
    moneda: string | null;
    tipoCuenta: string | null;
  } | null = null;
  let verificacionId: string | null = null;

  try {
    const r = await applyWallet(db, {
      userId: input.userId,
      // NEGATIVO: el ledger lleva el signo. La `Withdrawal` guarda el importe en positivo, que es lo
      // que la persona pidió y lo que se le va a transferir.
      amountCents: -input.importeCents,
      currency: DEFAULT_CURRENCY,
      entryType: "DEBIT",
      refType: "WITHDRAWAL",
      refId: retiradaId,
      idempotencyKey,
      antesDeAplicar: async (tx, saldo) => {
        // UN DESCUADRE ABIERTO (PRC), lo PRIMERO: si su saldo está en revisión, nada de lo que la
        // persona pueda hacer (otro método, otro importe) cambia la respuesta. Con el `User` ya
        // bloqueado: la reconciliación abre y cierra el incidente con ese mismo cerrojo.
        if (await tieneDescuadreAbierto(tx, input.userId)) {
          throw new RechazoDentro({ rechazo: "SALDO_EN_REVISION", saldoCents: saldo });
        }

        // LA AUTORIZACIÓN VA EN EL `where`, no en un `if` después de leer: un método de otra persona
        // sencillamente no se encuentra, y se responde lo mismo que si no existiera.
        const metodo = await tx.paymentMethod.findFirst({
          where: { id: input.metodoPagoId, userId: input.userId },
          select: {
            metodo: true,
            datosPago: true,
            pista: true,
            verificacionId: true,
            titularRevisionDesde: true,
            ibanHuella: true,
            pais: true,
            moneda: true,
            tipoCuenta: true,
          },
        });
        if (!metodo) throw new RechazoDentro({ rechazo: "METODO_NO_EXISTE", saldoCents: 0 });

        // LA IDENTIDAD (PV1), con la fila ya bloqueada.
        const usuario = await tx.user.findUnique({
          where: { id: input.userId },
          select: SELECT_IDENTIDAD,
        });
        // LA PUERTA DEL DINERO: la decide `puedeCobrar`, la misma función pura que la del reto.
        // Antes del importe y del débito: quien no puede cobrar no llega a tocar su saldo.
        const identidad = puedeCobrar(usuario ?? FILA_SIN_IDENTIDAD);
        if (!identidad.cobra && identidad.motivo === "DOCUMENTO_EN_OTRA_CUENTA") {
          throw new RechazoDentro({ rechazo: "DOCUMENTO_EN_OTRA_CUENTA", saldoCents: saldo });
        }
        if (!identidad.cobra) {
          throw new RechazoDentro({
            rechazo: "IDENTIDAD",
            identidad: identidad.motivo,
            saldoCents: saldo,
          });
        }

        // EL TITULAR (PV4): comprobado contra la aprobación de AHORA y sin revisión pendiente.
        const exigida = configIdentidad().exigida;
        if (!metodoCobrable(metodo, usuario?.identidadAprobadaId ?? null, exigida)) {
          throw new RechazoDentro({ rechazo: "TITULAR_SIN_COMPROBAR", saldoCents: saldo });
        }

        // UN IBAN DE ANTES DE WISE (PCI), con la fila del método leída AQUÍ, dentro: si se mirara
        // fuera, el método podría reemplazarse o borrarse entre la comprobación y el débito. Sin
        // moneda de cobro no hay a qué convertir el pago, y sin dirección el banco lo devuelve.
        if (metodo.moneda === null) {
          throw new RechazoDentro({ rechazo: "METODO_INCOMPLETO", saldoCents: saldo });
        }

        // EL IMPORTE, contra el saldo BLOQUEADO (el ledger lo vuelve a mirar al debitar).
        const importe = evaluarImporte(input.importeCents, saldo);
        if (!importe.ok) throw new RechazoDentro({ rechazo: importe.motivo, saldoCents: saldo });

        elegido = {
          metodo: metodo.metodo,
          datosPago: metodo.datosPago,
          pista: metodo.pista,
          pais: metodo.pais,
          moneda: metodo.moneda,
          tipoCuenta: metodo.tipoCuenta,
        };
        verificacionId = exigida ? metodo.verificacionId : null;
      },
      trasAplicar: async (tx) => {
        if (!elegido) throw new Error("retirada sin método elegido");
        await tx.withdrawal.create({
          data: {
            id: retiradaId,
            userId: input.userId,
            amountCents: input.importeCents,
            currency: DEFAULT_CURRENCY,
            status: "PENDING",
            // ┌─ LA COPIA (SNAPSHOT), Y POR QUÉ NO UNA REFERENCIA AL MÉTODO ─────────────────────┐
            // │ La retirada se queda con los datos TAL CUAL estaban al pedirla, ya cifrados: se  │
            // │ copia el blob sin descifrarlo, así que el IBAN no llega a estar en claro ni en   │
            // │ memoria por este camino. Si apuntara al `PaymentMethod`, cambiar o borrar el     │
            // │ método reescribiría —o borraría— a dónde iba un pago YA PEDIDO, y el admin se    │
            // │ encontraría una solicitud pendiente sin destino, o con otro. Lo que se pidió no  │
            // │ se puede editar después.                                                         │
            // └──────────────────────────────────────────────────────────────────────────────────┘
            metodo: elegido.metodo,
            datosPago: elegido.datosPago,
            pista: elegido.pista,
            // País del banco, moneda de cobro y tipo de cuenta de Wise (PCI): también copia.
            paisCobro: elegido.pais,
            monedaCobro: elegido.moneda,
            tipoCuenta: elegido.tipoCuenta,
            // Contra qué aprobación estaba comprobado el titular al pedirla (PV4): también copia.
            verificacionId,
            idempotencyKey,
          },
        });
      },
    });

    if (!r.applied) {
      // EL DOBLE ENVÍO. La clave ya se usó, así que no se ha debitado nada esta vez: se devuelve la
      // retirada que ya existe, no una nueva. Que el formulario se envíe dos veces es lo normal
      // (doble clic, reintento del móvil); que cobre dos veces, no.
      const yaExiste = await db.withdrawal.findUnique({
        where: { idempotencyKey },
        select: { id: true },
      });
      return {
        ok: true,
        rechazo: null,
        retiradaId: yaExiste?.id ?? null,
        creada: false,
        saldoCents: r.balance,
      };
    }

    return { ok: true, rechazo: null, retiradaId, creada: true, saldoCents: r.balance };
  } catch (e) {
    if (e instanceof RechazoDentro) {
      return {
        ok: false,
        rechazo: e.rechazo,
        ...(e.identidad ? { identidad: e.identidad } : {}),
        retiradaId: null,
        creada: false,
        saldoCents: e.saldoCents,
      };
    }
    if (e instanceof LedgerError && e.code === "USER_NOT_FOUND") {
      return {
        ok: false,
        rechazo: "USUARIO_NO_EXISTE",
        retiradaId: null,
        creada: false,
        saldoCents: 0,
      };
    }
    // El saldo lo decide la transacción: si otra solicitud se coló en medio, el ledger lo ve y
    // rechaza. Aquí se traduce a algo que la persona entiende.
    if (e instanceof LedgerError && e.code === "INSUFFICIENT_BALANCE") {
      return { ok: false, rechazo: "SIN_SALDO", retiradaId: null, creada: false, saldoCents: 0 };
    }
    throw e;
  }
}

/**
 * UN RECHAZO DECIDIDO DENTRO DE LA TRANSACCIÓN. Lanza para que la transacción se deshaga (no se ha
 * escrito nada todavía: `antesDeAplicar` va antes del débito) y lleva el motivo fuera.
 */
class RechazoDentro extends Error {
  readonly rechazo: RechazoRetiradaMotivo;
  readonly identidad: MotivoIdentidad | undefined;
  readonly saldoCents: number;
  constructor(d: {
    rechazo: RechazoRetiradaMotivo;
    identidad?: MotivoIdentidad;
    saldoCents: number;
  }) {
    super(`retirada rechazada: ${d.rechazo}`);
    this.rechazo = d.rechazo;
    this.identidad = d.identidad;
    this.saldoCents = d.saldoCents;
  }
}

/**
 * EL HISTORIAL PROPIO. Este DTO es la PUERTA: lo que no esté aquí no sale del servidor.
 *
 * `datosPago` NO está, y no por olvido: es PII financiera cifrada y no tiene nada que hacer en una
 * respuesta de usuario —ni siquiera la suya—, porque el cliente no necesita su IBAN para pintar una
 * lista y cada sitio por el que viaja un dato es un sitio donde puede quedarse. Lo que se enseña es
 * `pista`, que son cuatro caracteres y sirve para reconocer la fila. Es la misma disciplina que la
 * nota del ajuste de Boost: la puerta es el DTO, no el `select`.
 */
export interface RetiradaPropia {
  id: string;
  amountCents: number;
  currency: string;
  status: string;
  metodo: string;
  pista: string;
  createdAt: Date;
  /**
   * Cuándo se movió por última vez (la aceptó, la puso en camino, la pagó o la rechazó). Es el ÚNICO
   * instante de transición que la fila guarda: no hay una fecha por paso, así que la vista no puede
   * decir "aceptada el 13" y "pagada el 14" — diría dos fechas y solo una es un dato.
   */
  actualizadaEn: Date | null;
  /**
   * POR QUÉ se rechazó, como DATO (P5b3): el texto del equipo, un motivo VÁLIDO de la lista o
   * `desconocido`. `null` si no está rechazada o si es de antes de que esto existiera.
   *
   * SALE YA RESUELTO DEL SERVIDOR (`rechazoParaMostrar`): el fail-open (una clave que ya no existe cae
   * en `desconocido`) ocurre en UN solo sitio, y lo que viaja es una de esas tres formas, nunca la
   * clave cruda de la fila. La frase la compone la vista en el idioma de quien mira.
   */
  motivoRechazo: RechazoParaMostrar | null;
}

export interface PaginaRetiradas {
  items: RetiradaPropia[];
  /** Cursor OPACO de la página siguiente; `null` = no hay más. */
  nextCursor: string | null;
}

/** Tope duro por página: el cliente no elige cuánto se le sirve. */
const LIMITE_MAX = 20;

/**
 * Una página del historial propio, las más recientes primero.
 *
 * KEYSET, JAMÁS OFFSET. Aquí el motivo es concreto: el histórico se lee de arriba abajo y mientras
 * tanto la persona puede pedir OTRO cobro, que entra por arriba. Con `OFFSET 20`, esa fila nueva
 * desplaza la ventana y la segunda página REPITE la última de la primera. Con `(createdAt, id) <
 * (t, i)` la referencia es un valor de orden y nada se repite ni se salta. Recorre de una pasada el
 * índice [userId, createdAt, id], que ya existía.
 */
/**
 * UN MOVIMIENTO DEL MONEDERO, dicho para su dueño.
 *
 * ┌─ ESTE DTO TIENE UN CAMPO QUE NO EXISTE A PROPÓSITO ───────────────────────────────────────────┐
 * │ `refId`. En un ajuste manual, el `refId` de la fila es el ID DEL ADMIN que lo firmó, y eso no │
 * │ se le enseña al dueño de la cuenta —es la misma regla que mantiene fuera del historial propio │
 * │ la nota y el handle del ajuste de puntos—. Como el concepto se deriva de `refType`, el `refId`│
 * │ no hace falta para nada aquí, así que no se selecciona siquiera.                              │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export interface MovimientoMonedero {
  id: string;
  /** Con signo: positivo entra, negativo sale. El importe en céntimos, como todo el dinero. */
  amountCents: number;
  currency: string;
  /** Clave del concepto (`refType`). La frase la pone el copy, no la fila. */
  concepto: string | null;
  /**
   * El TÍTULO del reto de un premio (`refType` CHALLENGE), para decir «Premio · <reto>» y no un
   * genérico (PQA-1, hallazgo 39). `null` en el resto, o si el reto ya no está.
   */
  reto: string | null;
  createdAt: Date;
}

/**
 * LOS ÚLTIMOS MOVIMIENTOS DEL MONEDERO. Existe porque el saldo tenía que poder explicarse: desde que
 * el admin puede ajustarlo, una cuenta puede ver su dinero cambiar sin una sola línea que lo cuente,
 * y un saldo que se mueve solo es indistinguible de un error.
 *
 * ┌─ ANTES ERA UN TOPE (LOS 10 ÚLTIMOS) Y AHORA ES UNA PÁGINA (PU1) ──────────────────────────────┐
 * │ Se quedaba en los diez últimos porque `WalletLedger` solo tenía índice por `userId`. Ahora se  │
 * │ recorre entero con el MISMO keyset de `misRetiradas` —`(createdAt, id) < (t, i)`, jamás        │
 * │ `OFFSET`—, apoyado en el índice `[userId, createdAt, id]` que entra con su migración         │
 * │ (`movimientos_monedero_keyset`): sin él, cada página ordenaría en memoria todas las filas de   │
 * │ la persona.                                                                                   │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */
export async function misMovimientosMonedero(
  db: PrismaClient,
  userId: string,
  opts: { cursor?: string | null; limite?: number } = {},
): Promise<PaginaMovimientos> {
  const limite = Math.min(Math.max(1, Math.floor(opts.limite ?? LIMITE_MAX)), LIMITE_MAX);
  const desde = decodificarCursorTiempo(opts.cursor);
  const filas = await db.walletLedger.findMany({
    where: { userId, ...dondeDesde(desde) },
    // DESC en las DOS columnas: una sola pasada del índice hacia atrás.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // Una de más: así se sabe si hay página siguiente sin un `count` aparte.
    take: limite + 1,
    // `refId` se LEE pero no SALE: ver el docblock del DTO (en un ajuste es el id del admin). Solo
    // sirve para buscar el título del reto de un premio, y se queda aquí.
    select: {
      id: true,
      amountCents: true,
      currency: true,
      refType: true,
      refId: true,
      createdAt: true,
    },
  });
  const hayMas = filas.length > limite;
  const pagina = hayMas ? filas.slice(0, limite) : filas;
  const ultima = pagina[pagina.length - 1];
  // LOS TÍTULOS DE LOS RETOS DE LOS PREMIOS DE ESTA PÁGINA, en UNA consulta (como mucho, una página).
  const idsRetos = [
    ...new Set(pagina.flatMap((f) => (f.refType === "CHALLENGE" && f.refId ? [f.refId] : []))),
  ];
  const titulos =
    idsRetos.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db.challenge.findMany({
              where: { id: { in: idsRetos } },
              select: { id: true, title: true },
            })
          ).map((c) => [c.id, c.title]),
        );
  return {
    items: pagina.map(({ refType, refId, ...f }) => ({
      ...f,
      concepto: refType,
      reto: refType === "CHALLENGE" && refId ? (titulos.get(refId) ?? null) : null,
    })),
    nextCursor:
      hayMas && ultima
        ? codificarCursorTiempo({ creadoMs: ultima.createdAt.getTime(), id: ultima.id })
        : null,
  };
}

export interface PaginaMovimientos {
  items: MovimientoMonedero[];
  /** Cursor OPACO de la página siguiente; `null` = no hay más. */
  nextCursor: string | null;
}

export async function misRetiradas(
  db: PrismaClient,
  userId: string,
  opts: { cursor?: string | null; limite?: number } = {},
): Promise<PaginaRetiradas> {
  const limite = Math.min(Math.max(1, Math.floor(opts.limite ?? LIMITE_MAX)), LIMITE_MAX);
  const desde = decodificarCursorTiempo(opts.cursor);

  const filas = await db.withdrawal.findMany({
    where: { userId, ...dondeDesde(desde) },
    // DESC en las DOS columnas: una sola pasada del índice hacia atrás.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // Una de más: así se sabe si hay página siguiente sin un `count` aparte.
    take: limite + 1,
    select: {
      id: true,
      amountCents: true,
      currency: true,
      status: true,
      metodo: true,
      pista: true,
      createdAt: true,
      procesadaEn: true,
      motivoRechazo: true,
      motivoRechazoTexto: true,
    },
  });

  const hayMas = filas.length > limite;
  const pagina = hayMas ? filas.slice(0, limite) : filas;
  const ultima = pagina[pagina.length - 1];

  return {
    // La CLAVE se traduce aquí y no viaja: lo que sale es la frase. Ver el DTO.
    items: pagina.map(({ procesadaEn, motivoRechazo, motivoRechazoTexto, ...r }) => ({
      ...r,
      actualizadaEn: procesadaEn,
      motivoRechazo: rechazoParaMostrar(motivoRechazo, motivoRechazoTexto),
    })),
    nextCursor:
      hayMas && ultima
        ? codificarCursorTiempo({ creadoMs: ultima.createdAt.getTime(), id: ultima.id })
        : null,
  };
}
