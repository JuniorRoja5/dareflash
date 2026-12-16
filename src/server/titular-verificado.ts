/**
 * EL TITULAR CONTRA LA IDENTIDAD VERIFICADA (PV4) — server-only.
 *
 * El COMPARADOR: el único sitio fuera del panel que descifra el nombre verificado (lo vigila
 * `tests/titular-censo`), y lo descifra para devolver UNA palabra («COINCIDE» o «REVISION»), nunca el
 * nombre. El nombre en claro no sale de `compararTitular`, no va a un log y no viaja a ninguna respuesta:
 * a la persona NUNCA se le enseña (decisión del 8 dic: si le roban la cuenta, sería una fuga).
 *
 * Aquí viven también los dos caminos que comparan los métodos que YA existen:
 *  - `revalidarTitulares`, al aplicar una aprobación nueva (enganche del job de sincronizar, E): el
 *    nombre llega en claro de Didit, así que ni siquiera se descifra;
 *  - `rellenarHuellasIban`, el paso del worker al arrancar que pone al día los métodos de antes de la PV4
 *    (huella del IBAN y comparación del titular), idempotente.
 */
import "server-only";

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { leerDatosCobro, titularDeDatos } from "@/lib/datos-cobro";
import {
  coincideTitular,
  leerNombreVerificado,
  type NombreVerificado,
  type ResultadoTitular,
} from "@/lib/titular-coincide";
import { configIdentidad } from "@/server/identidad-verificada";
import { sanearError } from "@/server/observability/sanitize-error";
import {
  descifrarDatoDePago,
  descifrarNombreVerificado,
  huellasIban,
  pistaDeDestino,
} from "@/server/security/cifrado-pagos";
import { ligarIban } from "@/server/services/ligar-iban";

/**
 * ¿Coincide el titular escrito con el nombre verificado (cifrado) de la cuenta? Sin nombre, o con uno
 * del formato de antes de la PV4 (que no se puede partir en nombre y apellidos), → REVISION: falla hacia
 * el admin, nunca hacia «coincide».
 */
export function compararTitular(
  nombreVerificadoCifrado: string | null,
  titular: string,
): ResultadoTitular {
  if (!nombreVerificadoCifrado) return "REVISION";
  const nombre = leerNombreVerificado(descifrarNombreVerificado(nombreVerificadoCifrado));
  return nombre ? coincideTitular(nombre, titular) : "REVISION";
}

/** El titular de un `datosPago` cifrado, de cualquiera de sus dos formas (`leerDatosCobro`). */
function titularDe(datosPago: string): string {
  const d = leerDatosCobro(descifrarDatoDePago(datosPago));
  return d ? titularDeDatos(d) : "";
}

/**
 * El IBAN de un `datosPago` cifrado. Solo lo usa el relleno de los métodos de antes de la PV4, que son
 * todos de la forma antigua (IBAN y titular): la cuenta de Wise (PCI) nació con su huella.
 */
function ibanDe(datosPago: string): string {
  const d = leerDatosCobro(descifrarDatoDePago(datosPago));
  return d?.v === 1 ? d.iban : "";
}

/**
 * Cómo queda el titular de un método al guardarlo: comprobado, a revisión, o «NO_EXIGIDO» (la puerta de
 * identidad apagada: no hay nombre verificado con el que comparar, y no se le exige a nadie).
 */
export type EstadoTitular = ResultadoTitular | "NO_EXIGIDO";

/**
 * LA COMPROBACIÓN DEL TITULAR AL GUARDAR UN MÉTODO, con la fila de `User` ya bloqueada.
 *
 * Con la puerta APAGADA no se compara nada y el método queda sin comprobar y SIN revisión: si no, cada
 * alta iría a la cola del admin por no tener con qué compararse, y la retirada (que con la puerta
 * apagada no lo exige, ver `metodoCobrable`) seguiría como siempre. La huella del IBAN, en cambio, va
 * siempre: «un IBAN, una cuenta» es antifraude, no identidad.
 */
export function comprobarTitular(
  usuario: { identidadAprobadaId: string | null; nombreVerificadoCifrado: string | null } | null,
  titular: string,
  ahora: Date,
): {
  estado: EstadoTitular;
  datos: { verificacionId: string | null; titularRevisionDesde: Date | null };
} {
  if (!configIdentidad().exigida) {
    return { estado: "NO_EXIGIDO", datos: { verificacionId: null, titularRevisionDesde: null } };
  }
  const estado = compararTitular(usuario?.nombreVerificadoCifrado ?? null, titular);
  return {
    estado,
    datos: datosDeComprobacion(estado, usuario?.identidadAprobadaId ?? null, ahora),
  };
}

/** Los datos de una comprobación, listos para el `data` de un `PaymentMethod`. */
export function datosDeComprobacion(
  resultado: ResultadoTitular,
  verificacionId: string | null,
  ahora: Date,
): { verificacionId: string | null; titularRevisionDesde: Date | null } {
  return resultado === "COINCIDE" && verificacionId
    ? { verificacionId, titularRevisionDesde: null }
    : { verificacionId: null, titularRevisionDesde: ahora };
}

/**
 * REVALIDA TODOS LOS MÉTODOS de una persona contra un nombre verificado NUEVO (PV4 · E). Corre DENTRO de
 * la transacción de `aplicarAprobacion`, con `User` ya bloqueado (el mismo cerrojo que guardar un
 * método y que pedir una retirada: nada se cuela entre la aprobación y la revalidación).
 *  - coincide → `verificacionId` = la aprobación nueva, sin revisión;
 *  - no coincide → sin comprobar y a revisión desde `ahora`.
 * Un método que ya estaba en revisión y sigue sin coincidir conserva su fecha (no se le «reinicia» la
 * cola). Idempotente: repetirla con el mismo nombre deja lo mismo.
 *
 * LOS DE HUELLA VACÍA NO SE TOCAN (PCK): son de antes de la PV4 y los compara `rellenarHuellasIban`
 * al ponerles la huella (con el nombre de ese momento, que ya será este). Y si son ILEGIBLES, descifrarlos
 * aquí lanzaría y tumbaría la aprobación entera de la persona, en cada reintento. Se quedan como están:
 * sin comprobar, y por tanto sin cobrarse.
 */
export async function revalidarTitulares(
  tx: Prisma.TransactionClient,
  entrada: { userId: string; verificacionId: string; nombre: NombreVerificado; ahora: Date },
): Promise<void> {
  const metodos = await tx.paymentMethod.findMany({
    where: { userId: entrada.userId, ibanHuella: { not: "" } },
    select: { id: true, datosPago: true, titularRevisionDesde: true, ibanHuella: true },
  });
  if (metodos.length === 0) return;
  // UN IBAN LIGADO A OTRA CUENTA no se da por bueno aunque el titular coincida (solo puede pasar con un
  // método de antes de la PV4 que compartía cuenta bancaria con otra persona): sigue en revisión.
  const ligados = await tx.ibanHuella.findMany({
    where: { huella: { in: metodos.map((m) => m.ibanHuella).filter((h) => h !== "") } },
    select: { huella: true, userId: true },
  });
  const deOtra = new Set(ligados.filter((l) => l.userId !== entrada.userId).map((l) => l.huella));
  for (const m of metodos) {
    const r = deOtra.has(m.ibanHuella)
      ? "REVISION"
      : coincideTitular(entrada.nombre, titularDe(m.datosPago));
    const datos = datosDeComprobacion(r, entrada.verificacionId, entrada.ahora);
    await tx.paymentMethod.update({
      where: { id: m.id },
      data: r === "REVISION" && m.titularRevisionDesde ? { verificacionId: null } : datos,
    });
  }
}

/**
 * LOS MÉTODOS DE ANTES DE LA PV4 (`ibanHuella = ''`), PUESTOS AL DÍA. Lo llama el worker al arrancar.
 *
 * SQL no puede calcular la huella (es un HMAC con una clave que la base de datos no tiene), así que la
 * migración deja la cadena vacía y esto descifra, calcula y escribe. Por cada método, en su transacción
 * con el `User` bloqueado:
 *  1. la huella; y el IBAN se liga a la cuenta que lo usó PRIMERO (los métodos se recorren por fecha):
 *     si ya estaba ligado a otra, el método se queda igual pero a revisión (lo mira un admin: dos cuentas
 *     con la misma cuenta bancaria es justo lo que «un IBAN, una cuenta» quiere ver);
 *  2. el titular contra el nombre verificado de HOY (si lo hay): comprobado o a revisión.
 *
 * IDEMPOTENTE: solo toca filas con la huella vacía, y la escribe en la misma transacción. Dos workers a
 * la vez no hacen daño (el `updateMany` condicionado y el `INSERT IGNORE` de la huella lo resuelven).
 *
 * UN MÉTODO ILEGIBLE NO PARA A LOS DEMÁS (PCK). Uno que no se descifra (otra clave, un dato roto) o
 * cuyo contenido no es un destino con IBAN se apunta en el log —su id y la CLASE del error, nunca el
 * dato— y se salta. Antes lanzaba y cortaba el lote entero en cada arranque; y como la consulta cogía
 * siempre los mismos `ibanHuella = ''` por fecha, 500 ilegibles al principio dejaban sin huella a todos
 * los de detrás para siempre. Por eso se avanza por KEYSET (`createdAt`, `id`) desde el último visto:
 * dentro de una ejecución, un ilegible se lee una vez y no vuelve a tapar a nadie. Se termina cuando una
 * pasada no encuentra filas, no cuando rellena cero (una pasada entera de ilegibles rellena cero y aún
 * puede haber buenos detrás).
 *
 * El ilegible se queda con la huella vacía y sin comprobar (`verificacionId` nulo): no se cobra con él
 * (`metodoCobrable`), no lo toca una revalidación (`revalidarTitulares`) y el panel lo cuenta
 * («Métodos de cobro ilegibles», `contarMetodosIlegibles`). El siguiente arranque lo vuelve a intentar.
 */
export async function rellenarHuellasIban(
  db: PrismaClient,
  opciones: { ahora: Date; lote?: number },
): Promise<{ rellenados: number; fallidos: number }> {
  const lote = opciones.lote ?? 500;
  let rellenados = 0;
  let fallidos = 0;
  let desde: { createdAt: Date; id: string } | null = null;
  for (;;) {
    const pendientes: Array<{ id: string; userId: string; datosPago: string; createdAt: Date }> =
      await db.paymentMethod.findMany({
        where: {
          ibanHuella: "",
          ...(desde && {
            OR: [
              { createdAt: { gt: desde.createdAt } },
              { createdAt: desde.createdAt, id: { gt: desde.id } },
            ],
          }),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: lote,
        select: { id: true, userId: true, datosPago: true, createdAt: true },
      });
    if (pendientes.length === 0) break;
    for (const m of pendientes) {
      try {
        if (await rellenarUno(db, m, opciones.ahora)) rellenados += 1;
      } catch (e) {
        fallidos += 1;
        console.error(`[huellas-iban] método ${m.id} sin rellenar:`, sanearError(e));
      }
    }
    const ultimo = pendientes[pendientes.length - 1]!;
    desde = { createdAt: ultimo.createdAt, id: ultimo.id };
  }
  return { rellenados, fallidos };
}

/** Un destino que se descifra y se lee, pero no trae IBAN: ilegible igual (no hay huella que calcular). */
class MetodoSinIban extends Error {
  override name = "MetodoSinIban";
}

/** UN método de antes de la PV4, en su transacción. `true` si lo rellenó esta llamada. */
async function rellenarUno(
  db: PrismaClient,
  m: { id: string; userId: string; datosPago: string },
  ahora: Date,
): Promise<boolean> {
  const iban = ibanDe(m.datosPago);
  if (!iban) throw new MetodoSinIban();
  const huellas = huellasIban(iban);
  const titular = titularDe(m.datosPago);
  const pista = pistaDeDestino(iban);
  return db.$transaction(async (tx) => {
    const [u] = await tx.$queryRaw<
      Array<{ identidadAprobadaId: string | null; nombreVerificadoCifrado: string | null }>
    >`SELECT \`identidadAprobadaId\`, \`nombreVerificadoCifrado\` FROM \`User\` WHERE \`id\` = ${m.userId} FOR UPDATE`;
    // «UN IBAN, UNA CUENTA», con el mismo helper que guardar un método (`ligarIban`). El método guarda
    // la huella con la que el IBAN está ligado, sea de esta cuenta o de otra.
    const ligado = await ligarIban(tx, { huellas, userId: m.userId, pista, ahora });
    const datos =
      ligado.cuenta === "OTRA"
        ? datosDeComprobacion("REVISION", null, ahora)
        : comprobarTitular(u ?? null, titular, ahora).datos;
    const r = await tx.paymentMethod.updateMany({
      where: { id: m.id, ibanHuella: "" },
      data: { ibanHuella: ligado.huella, ...datos },
    });
    return r.count > 0;
  });
}
