import "server-only";

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import {
  FILA_SIN_IDENTIDAD,
  type FilaIdentidad,
  type MotivoIdentidad,
} from "@/lib/identidad-verificada";
import { type EstadoTitularVisible, estadoTitularVisible } from "@/lib/titular-coincide";
import { configIdentidad, puedeCobrar } from "@/server/identidad-verificada";
import { comprobarTitular, type EstadoTitular } from "@/server/titular-verificado";
import { ligarIban } from "./ligar-iban";
import { conReintentos } from "./publicidad-cerrojos";
import { type DatosCuenta, identificadorDeCuenta, serializarDatosCuenta } from "@/lib/datos-cobro";
import {
  cifradoDePagosDisponible,
  cifrarDatoDePago,
  huellasCuenta,
  pistaDeDestino,
} from "@/server/security/cifrado-pagos";

/**
 * LOS MÉTODOS DE PAGO GUARDADOS — dónde quiere cobrar una persona, configurado una vez.
 *
 * ┌─ POR QUÉ SE GUARDAN Y NO SE TECLEAN EN CADA COBRO ────────────────────────────────────────────┐
 * │ Antes, cada solicitud pedía el IBAN otra vez. Eso no es solo incómodo: cada tecleo es una     │
 * │ oportunidad de equivocarse en un número, y una transferencia a una cuenta equivocada no se    │
 * │ deshace sola. Guardándolo, el error solo puede ocurrir una vez y en un momento en que la      │
 * │ persona está mirando precisamente eso.                                                        │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SE GUARDAN CIFRADOS, con la misma clave y el mismo formato que la retirada. Y como allí, falla
 * CERRADA: sin `PAGOS_SECRET` no se cifra, y sin cifrar no se guarda.
 *
 * LA CUENTA LLEGA YA VALIDADA CONTRA WISE (PCI): la ruta la pasa antes por `prepararCuenta`, que
 * pide los requisitos de verdad del banco y la moneda y valida contra ellos (y si Wise no responde,
 * no llama aquí). Este servicio no habla con la red: una transacción con filas bloqueadas no puede
 * quedarse esperando a un tercero.
 *
 * NO HAY "EDITAR": se añade y se borra. Editar un método que ya se usó en una solicitud pendiente
 * invitaría a creer que esa solicitud cambia de destino, y no cambia —la retirada se queda con una
 * copia—. Añadir y borrar dice la verdad sin tener que explicarla.
 */

/**
 * `IBAN_EN_OTRA_CUENTA` (PV4): esa cuenta bancaria ya está ligada, para siempre, a otra cuenta de
 * RevolFlash («un IBAN, una cuenta», `IbanHuella`).
 */
export type RechazoMetodo = "SIN_CIFRADO" | "DEMASIADOS" | "IBAN_EN_OTRA_CUENTA";

/**
 * El resultado de guardar o reemplazar un método: o el id y cómo quedó el TITULAR (PV4: comprobado
 * contra la identidad verificada, o pendiente de revisión), o el rechazo (la identidad, con su motivo).
 */
export type ResultadoMetodo =
  | { ok: true; id: string; titular: EstadoTitular }
  | { ok: false; rechazo: RechazoMetodo }
  | { ok: false; rechazo: "IDENTIDAD"; identidad: MotivoIdentidad };

/** Lo que guardar un método lee de `User`, con la fila ya BLOQUEADA (una sola consulta). */
interface UsuarioParaMetodo extends FilaIdentidad {
  nombreVerificadoCifrado: string | null;
}

/**
 * BLOQUEA LA FILA DEL USUARIO Y LEE LO QUE DECIDE (PV4): la puerta de identidad y el nombre verificado,
 * en UNA consulta (`SELECT … FOR UPDATE`). Es la consulta que la puerta ya añadía (PV1), ahora con el
 * cerrojo: el mismo que toman la retirada, la aprobación de identidad y el panel, así que entre esta
 * lectura y el alta no se cuela una aprobación nueva, ni un admin que desliga el IBAN.
 */
async function bloquearUsuario(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<UsuarioParaMetodo | null> {
  const [u] = await tx.$queryRaw<UsuarioParaMetodo[]>`
    SELECT \`identidadAprobadaId\`, \`identidadAprobadaEntorno\`, \`identidadMenorEn\`,
           \`identidadDuplicadaEn\`, \`nombreVerificadoCifrado\`
      FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`;
  return u ?? null;
}

/**
 * LA PUERTA DEL DINERO (PV1): ¿puede esta cuenta configurar dónde cobrar? La decide `puedeCobrar`, la
 * misma función pura que la del reto, con la fila que `bloquearUsuario` ya leyó. Sin fila, se decide
 * como sin verificar.
 */
function rechazoDeIdentidad(
  fila: FilaIdentidad | null,
): { ok: false; rechazo: "IDENTIDAD"; identidad: MotivoIdentidad } | null {
  const h = puedeCobrar(fila ?? FILA_SIN_IDENTIDAD);
  return h.cobra ? null : { ok: false, rechazo: "IDENTIDAD", identidad: h.motivo };
}

/**
 * UN RECHAZO QUE TIENE QUE DESHACER LO YA ESCRITO. Una transacción interactiva de Prisma solo revierte
 * si el callback LANZA; devolver la confirma. Este error lleva el resultado fuera y `deshaciendo` lo
 * devuelve como un rechazo normal, con la transacción ya deshecha.
 */
class Deshacer extends Error {
  constructor(readonly resultado: ResultadoMetodo) {
    super("rechazo que deshace la transacción");
  }
}

/** La transacción con sus reintentos (1020/1213), y un `Deshacer` convertido en su resultado. */
async function deshaciendo(fn: () => Promise<ResultadoMetodo>): Promise<ResultadoMetodo> {
  try {
    return await conReintentos(fn);
  } catch (e) {
    if (e instanceof Deshacer) return e.resultado;
    throw e;
  }
}

/**
 * Lo que se calcula FUERA de la transacción (CPU): el cifrado, la pista y las huellas (la actual y las
 * de las claves de huella retiradas, si las hay: ver `ligarIban`).
 */
function prepararDestino(cuenta: DatosCuenta) {
  return {
    datosPago: cifrarDatoDePago(serializarDatosCuenta(cuenta)),
    pista: pistaDeDestino(identificadorDeCuenta(cuenta)),
    huellas: huellasCuenta(cuenta),
    // En claro: no identifican a nadie y son lo que se lista sin descifrar (PCI).
    columnas: { pais: cuenta.pais, moneda: cuenta.moneda, tipoCuenta: cuenta.tipo },
  };
}

/** Un tope sano. No es una regla de producto: es que una lista de cuentas no es un cajón. */
export const MAX_METODOS_PAGO = 5;

export interface MetodoPagoPropio {
  id: string;
  metodo: string;
  /** Los cuatro últimos caracteres del destino. Lo ÚNICO que se enseña sin descifrar. */
  pista: string;
  createdAt: Date;
  /**
   * EL TITULAR (PV4), YA RESUELTO: se puede cobrar con él, está pendiente de revisión o sin comprobar.
   * Ni `verificacionId` ni el nombre verificado viajan: a la persona no se le enseña nunca el nombre
   * de su documento (decisión del 8 dic), y el id de una verificación no le dice nada.
   */
  comprobacion: EstadoTitularVisible;
  /** El país del banco, la moneda en que se recibe y el tipo de cuenta de Wise. `null` = de antes de Wise. */
  pais: string | null;
  moneda: string | null;
  tipoCuenta: string | null;
  /**
   * ¿Tiene todo lo que hace falta para pagar desde Wise? Un método de antes de Wise (solo IBAN) no:
   * le faltan la moneda de cobro y la dirección, y no se puede pedir un cobro con él hasta completarlo.
   */
  completo: boolean;
}

/**
 * Guarda un método. Devuelve el motivo del rechazo, no un booleano: quien llama tiene que poder
 * decirle a la persona QUÉ pasa, y "false" no se le enseña a nadie.
 */
export async function guardarMetodoPago(
  db: PrismaClient,
  /** La cuenta YA VALIDADA contra Wise (`prepararCuenta`). */
  input: { userId: string; cuenta: DatosCuenta; ahora?: Date },
): Promise<ResultadoMetodo> {
  if (!cifradoDePagosDisponible()) return { ok: false, rechazo: "SIN_CIFRADO" };
  const ahora = input.ahora ?? new Date();
  const { datosPago, pista, huellas, columnas } = prepararDestino(input.cuenta);

  // UNA TRANSACCIÓN con `User` bloqueado (PV4): la identidad, la huella, el tope y el alta. Todo lo que
  // RECHAZA va antes de la primera escritura, salvo la huella (ver `ligarIban`), que si es de otra
  // cuenta no ha escrito nada. Devolver desde la transacción la CONFIRMA: nada de lo que se devuelve
  // como rechazo deja una escritura a medias.
  return deshaciendo(() =>
    db.$transaction(async (tx): Promise<ResultadoMetodo> => {
      const usuario = await bloquearUsuario(tx, input.userId);
      // LA IDENTIDAD, la primera: quien no puede cobrar no tiene por qué teclear un IBAN.
      const identidad = rechazoDeIdentidad(usuario);
      if (identidad) return identidad;

      // «UN IBAN, UNA CUENTA» (`ligarIban`): si es de otra cuenta, no se ha escrito nada.
      const ligado = await ligarIban(tx, { huellas, userId: input.userId, pista, ahora });
      if (ligado.cuenta === "OTRA") return { ok: false, rechazo: "IBAN_EN_OTRA_CUENTA" };

      // El tope, DESPUÉS de ligar el IBAN: por eso su rechazo LANZA (`Deshacer`) en vez de devolver.
      // Devolverlo confirmaría la huella recién insertada, y el IBAN quedaría ligado para siempre a una
      // cuenta que no llegó a guardarlo.
      const cuantos = await tx.paymentMethod.count({ where: { userId: input.userId } });
      if (cuantos >= MAX_METODOS_PAGO) throw new Deshacer({ ok: false, rechazo: "DEMASIADOS" });

      // EL TITULAR contra el nombre verificado: el nombre se descifra y se compara DENTRO de
      // `compararTitular`, y de ahí sale una palabra, nunca el nombre.
      const titular = comprobarTitular(usuario, input.cuenta.titular, ahora);
      const fila = await tx.paymentMethod.create({
        data: {
          userId: input.userId,
          metodo: "BANK",
          datosPago,
          pista,
          ibanHuella: ligado.huella,
          ...columnas,
          ...titular.datos,
        },
        select: { id: true },
      });
      return { ok: true, id: fila.id, titular: titular.estado };
    }),
  );
}

/**
 * LOS MÉTODOS DE UNA PERSONA. Este DTO es la PUERTA: `datosPago` no está, y no por olvido — el
 * cliente no necesita el IBAN para pintar una lista, y cada sitio por el que viaja un dato es un
 * sitio donde puede quedarse. Lo que se enseña es `pista`.
 */
export async function misMetodosPago(
  db: PrismaClient,
  userId: string,
  /** La aprobación de identidad que la cuenta tiene AHORA (de la lectura de `User` que ya se hizo). */
  identidadAprobadaId: string | null,
): Promise<MetodoPagoPropio[]> {
  const filas = await db.paymentMethod.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      metodo: true,
      pista: true,
      createdAt: true,
      verificacionId: true,
      titularRevisionDesde: true,
      // Solo para decidir el estado (sin huella no se cobra, PCK); no sale en el DTO.
      ibanHuella: true,
      pais: true,
      moneda: true,
      tipoCuenta: true,
    },
  });
  const exigida = configIdentidad().exigida;
  return filas.map(({ verificacionId, titularRevisionDesde, ibanHuella, ...m }) => ({
    ...m,
    completo: m.moneda !== null,
    comprobacion: estadoTitularVisible(
      { verificacionId, titularRevisionDesde, ibanHuella },
      identidadAprobadaId,
      exigida,
    ),
  }));
}

/**
 * REEMPLAZA un método: borra el viejo y guarda el nuevo, en UNA transacción.
 *
 * ┌─ POR QUÉ "REEMPLAZAR" Y NO "EDITAR" ──────────────────────────────────────────────────────────┐
 * │ Un editor de verdad tendría que RELLENAR el formulario con el IBAN guardado, y ese dato no     │
 * │ vuelve del servidor ni para su dueño: el DTO no lo lleva (es la puerta que impide que la PII   │
 * │ financiera ande suelta). Así que "editar" es inevitablemente volver a escribirlo entero. Lo    │
 * │ que la pantalla llama Editar es esto, y lo dice: se teclea de nuevo y sustituye al anterior.   │
 * │                                                                                                │
 * │ EN UNA TRANSACCIÓN, y no borrar-y-luego-crear desde el cliente, por dos motivos: un fallo      │
 * │ entre medias dejaría a la persona SIN método (y con el IBAN ya escrito, perdido), y el TOPE se │
 * │ cuenta después del borrado, así que quien tiene los cinco puede cambiar uno sin que le salte   │
 * │ "ya tienes todos los que caben".                                                               │
 * └────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * NO TOCA LAS SOLICITUDES EN CURSO, igual que borrar: cada retirada se quedó con su propia copia
 * cifrada al pedirse. Cambiar dónde quieres cobrar MAÑANA no reescribe a dónde iba un pago de AYER.
 */
export async function reemplazarMetodoPago(
  db: PrismaClient,
  input: { userId: string; metodoId: string; cuenta: DatosCuenta; ahora?: Date },
): Promise<ResultadoMetodo> {
  if (!cifradoDePagosDisponible()) return { ok: false, rechazo: "SIN_CIFRADO" };
  const ahora = input.ahora ?? new Date();

  // Se cifra ANTES de abrir la transacción: así la transacción no se queda esperando a una operación
  // de CPU con filas tomadas.
  const { datosPago, pista, huellas, columnas } = prepararDestino(input.cuenta);

  return deshaciendo(() =>
    db.$transaction(async (tx): Promise<ResultadoMetodo> => {
      // LA IDENTIDAD, la primera (ver `guardarMetodoPago`), con `User` bloqueado.
      const usuario = await bloquearUsuario(tx, input.userId);
      const identidad = rechazoDeIdentidad(usuario);
      if (identidad) return identidad;

      // LA HUELLA del IBAN NUEVO (PV4). Si es de otra cuenta, no se ha escrito nada todavía.
      const ligado = await ligarIban(tx, { huellas, userId: input.userId, pista, ahora });
      if (ligado.cuenta === "OTRA") return { ok: false, rechazo: "IBAN_EN_OTRA_CUENTA" };

      // ┌─ EL TOPE SE DECIDE ANTES DE BORRAR, y esto es un fallo que casi escribo ────────────────────┐
      // │ La primera versión borraba, contaba y devolvía `DEMASIADOS` si no cabía. Pero una           │
      // │ transacción interactiva de Prisma solo revierte si el callback LANZA: devolver un valor la  │
      // │ CONFIRMA. O sea que ese rechazo habría dejado a la persona sin su método y con el IBAN      │
      // │ recién tecleado perdido — un "no se ha podido" que sí hizo algo, que es la peor clase.      │
      // │ Decidiendo antes, el único camino que borra es el que también crea.                         │
      // └─────────────────────────────────────────────────────────────────────────────────────────────┘
      // La autorización, en el `where`: el método de otra persona no cuenta como "el que sustituyo",
      // así que la operación se trata como un alta normal y el tope decide.
      const sustituye = await tx.paymentMethod.count({
        where: { id: input.metodoId, userId: input.userId },
      });
      const cuantos = await tx.paymentMethod.count({ where: { userId: input.userId } });
      // Desde la PV4 la huella ya está escrita: el rechazo del tope LANZA para deshacerla (`Deshacer`).
      if (cuantos - sustituye >= MAX_METODOS_PAGO) {
        throw new Deshacer({ ok: false, rechazo: "DEMASIADOS" });
      }

      if (sustituye > 0) {
        // El IBAN del método que se va SIGUE LIGADO a esta cuenta (`IbanHuella` no se toca): «un IBAN,
        // una cuenta» es permanente, también después de reemplazarlo.
        await tx.paymentMethod.deleteMany({ where: { id: input.metodoId, userId: input.userId } });
      }

      const titular = comprobarTitular(usuario, input.cuenta.titular, ahora);
      const fila = await tx.paymentMethod.create({
        data: {
          userId: input.userId,
          metodo: "BANK",
          datosPago,
          pista,
          ibanHuella: ligado.huella,
          ...columnas,
          ...titular.datos,
        },
        select: { id: true },
      });
      return { ok: true, id: fila.id, titular: titular.estado };
    }),
  );
}

/**
 * Borra un método. LA AUTORIZACIÓN VA EN EL `where`, no en un `if` después de leer: si la fila no
 * es de quien pide, el `deleteMany` borra cero y se responde lo mismo que si no existiera. Nadie
 * averigua por la respuesta si el método de otra persona existe.
 *
 * NO TOCA LAS SOLICITUDES EN CURSO: cada una guardó su propia copia cifrada al pedirse.
 */
export async function borrarMetodoPago(
  db: PrismaClient,
  input: { userId: string; metodoId: string },
): Promise<{ borrado: boolean }> {
  const r = await db.paymentMethod.deleteMany({
    where: { id: input.metodoId, userId: input.userId },
  });
  return { borrado: r.count > 0 };
}
