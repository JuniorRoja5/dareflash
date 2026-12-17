import "server-only";

import { FRASE_RECHAZO, type MotivoRechazo } from "@/config/constants";
import type { PrismaClient } from "@/generated/prisma/client";
import { CUENTA_ELIMINADA, aliasParaPanel } from "@/lib/cuenta-eliminada";
import { csvDocumento } from "@/lib/csv";
import { centimosAImporte } from "@/lib/dinero";
import type { RangoExport } from "@/lib/rango-export";
import { leerDatosCobro, paisYMoneda, titularDeDatos, type DatosCobro } from "@/lib/datos-cobro";
import { descifrarDatoDePago } from "@/server/security/cifrado-pagos";
import { rellenadorDeSoporte } from "@/server/soporte";

import { ACCION_AJUSTE_SALDO } from "./monedero-admin";

/**
 * EXPORTAR EL DINERO A CSV — para cuadrar contabilidad fuera.
 *
 * ┌─ EL DESTINO VA COMO PAÍS, MONEDA Y PISTA; NUNCA EL IDENTIFICADOR ENTERO (PCI) ───────────────┐
 * │ Hasta la PCI este fichero sacaba el IBAN en claro «para conciliar». Pero conciliar con el     │
 * │ extracto no exige el número: el importe, la fecha, el país, la moneda y los cuatro últimos     │
 * │ (los mismos que ve la persona y que imprime el banco) identifican la transferencia. Un CSV se │
 * │ descarga, se reenvía y se olvida en una carpeta: con cien IBAN dentro es la fuga que nadie    │
 * │ recuerda haber creado. Así que salen `pais`, `moneda_cobro` y `cuenta` («····1332»), y el      │
 * │ TITULAR solo si la cuenta sigue existiendo. Una cuenta borrada se escribe «Cuenta eliminada», │
 * │ nunca su sello `del_…` (es un identificador interno, no un nombre).                            │
 * │                                                                                               │
 * │ Las barandillas de siempre siguen: SOLO ADMIN (la ruta, desde `secciones.ts`), CADA            │
 * │ EXPORTACIÓN SE AUDITA (quién, qué y cuántas filas), se descifra al vuelo y solo aquí (para el  │
 * │ titular y el país de un IBAN antiguo), y NO SE ESCRIBE EN DISCO.                               │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * SIN PAGINAR, a diferencia de las vistas: una exportación partida en páginas no cuadra nada. Lleva
 * TOPE, que es otra cosa — un número alto y explícito, para que el día que se alcance se sepa (la
 * ruta lo dice en la respuesta) en vez de truncar en silencio.
 *
 * ┌─ Y LLEVA RANGO DE FECHAS, QUE LO ELIGE QUIEN EXPORTA ───────────────────────────────────────┐
 * │ El rango se aplica EN EL `where`, no recortando después: recortar después ya ha leído las    │
 * │ filas —y aquí leer significa DESCIFRAR IBANes— y además habría gastado el tope en filas que  │
 * │ se iban a tirar. Sacar un año de datos de pago para cuadrar un mes es exactamente lo que un  │
 * │ export auditado no debe obligar a hacer: cuanto menos sale, menos hay que custodiar.          │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 */

/** Tope de filas por exportación. Alto a propósito; lo que importa es que exista y se diga. */
export const EXPORT_TOPE = 5000;

/**
 * El filtro por fecha, en UN sitio para los dos CSV de este fichero.
 *
 * `createdAt` y no otra columna: es la fecha que el CSV pinta y por la que ordena, así que es la
 * única por la que filtrar no sorprende a nadie. Semiabierto `[desde, hasta)`, como el rango.
 */
const enRango = (rango: RangoExport) => ({
  createdAt: { gte: rango.desde, lt: rango.hasta },
});

export interface Exportacion {
  csv: string;
  filas: number;
  /** `true` si se alcanzó el tope: hay más de las que caben, y la ruta tiene que decirlo. */
  truncada: boolean;
}

/** Lo que dice una celda cuyo dato no se puede descifrar. Sin el valor ni el error. */
const ILEGIBLE = "(no se ha podido descifrar)";

/** El destino descifrado (las dos formas, `leerDatosCobro`), o `null` si no se puede leer. */
function leerDestino(datosPago: string | null): DatosCobro | null {
  if (datosPago === null) return null;
  try {
    return leerDatosCobro(descifrarDatoDePago(datosPago));
  } catch {
    return null;
  }
}

/** El @ de cada usuario para el CSV, o `null` si la cuenta se borró o ya no está. */
async function nombresParaCsv(
  db: PrismaClient,
  ids: string[],
): Promise<(id: string | null) => string | null> {
  const usuarios = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true, deletedAt: true },
  });
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  return (id) => aliasParaPanel(id ? porId.get(id) : undefined);
}

/**
 * CSV DE RETIRADAS. El importe va en unidades (no en céntimos) porque esto lo abre una hoja de
 * cálculo y se va a sumar; los céntimos crudos obligarían a dividir a mano cada columna.
 */
export async function exportarRetiradas(
  db: PrismaClient,
  rango: RangoExport,
): Promise<Exportacion> {
  const filas = await db.withdrawal.findMany({
    where: enRango(rango),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: EXPORT_TOPE + 1,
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
      procesadaEn: true,
      motivoRechazo: true,
      motivoRechazoTexto: true,
    },
  });

  const truncada = filas.length > EXPORT_TOPE;
  const pagina = truncada ? filas.slice(0, EXPORT_TOPE) : filas;

  const nombre = await nombresParaCsv(
    db,
    pagina.map((f) => f.userId),
  );
  // El motivo con la dirección de soporte escrita, como lo leyó la persona (`{soporte}`, ver
  // `lib/soporte`). Sin motivo (null), sigue siendo null.
  const rellenar = await rellenadorDeSoporte();
  const fraseConSoporte = (t: string | null) => (t === null ? null : rellenar(t));

  const csv = csvDocumento(
    [
      "id",
      "usuario",
      "importe",
      "moneda",
      "metodo",
      "pais",
      "moneda_cobro",
      "cuenta",
      "titular",
      "estado",
      "solicitada",
      "procesada",
      "motivo_rechazo",
    ],
    pagina.map((f) => {
      const usuario = nombre(f.userId);
      const cuentaBorrada = usuario === null;
      const datos = leerDestino(f.datosPago);
      const donde = datos ? paisYMoneda(datos) : null;
      return [
        f.id,
        usuario ?? CUENTA_ELIMINADA,
        centimosAImporte(f.amountCents),
        f.currency,
        f.metodo,
        // PDC: de una cuenta borrada ya no hay `datosPago`; el país y la moneda siguen en sus copias.
        donde?.pais ?? f.paisCobro,
        donde?.moneda ?? f.monedaCobro,
        // La pista no necesita descifrar nada: es la columna que ya lo guarda.
        `····${f.pista}`,
        // El titular, solo si la cuenta existe. De una borrada no sale ni el nombre escrito.
        cuentaBorrada ? null : datos ? titularDeDatos(datos) : ILEGIBLE,
        f.status,
        f.createdAt.toISOString(),
        f.procesadaEn?.toISOString() ?? null,
        // El motivo, como lo lee la persona: la clave no le dice nada a quien cuadra las cuentas.
        f.motivoRechazo === "OTRO"
          ? f.motivoRechazoTexto
          : fraseConSoporte(FRASE_RECHAZO[f.motivoRechazo as MotivoRechazo] ?? f.motivoRechazo),
      ];
    }),
  );

  return { csv, filas: pagina.length, truncada };
}

/** CSV DE AJUSTES MANUALES. Sale del `AuditLog`, que es donde vive el motivo. */
export async function exportarAjustes(db: PrismaClient, rango: RangoExport): Promise<Exportacion> {
  const filas = await db.auditLog.findMany({
    where: { action: ACCION_AJUSTE_SALDO, ...enRango(rango) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: EXPORT_TOPE + 1,
    select: { id: true, actorId: true, targetId: true, metadata: true, createdAt: true },
  });

  const truncada = filas.length > EXPORT_TOPE;
  const pagina = truncada ? filas.slice(0, EXPORT_TOPE) : filas;

  const ids = [...new Set(pagina.flatMap((f) => [f.actorId, f.targetId].filter(Boolean)))];
  const nombre = await nombresParaCsv(db, ids as string[]);

  const meta = (m: unknown, k: string): unknown =>
    typeof m === "object" && m !== null ? (m as Record<string, unknown>)[k] : undefined;

  const csv = csvDocumento(
    ["id", "admin", "usuario", "importe", "saldo_antes", "saldo_despues", "motivo", "fecha"],
    pagina.map((f) => {
      const delta = meta(f.metadata, "deltaCents");
      const antes = meta(f.metadata, "antes");
      const despues = meta(f.metadata, "despues");
      const nota = meta(f.metadata, "nota");
      return [
        f.id,
        nombre(f.actorId) ?? CUENTA_ELIMINADA,
        nombre(f.targetId) ?? CUENTA_ELIMINADA,
        // Vacío y no 0 si el dato no está: un 0 en una columna de dinero se suma.
        typeof delta === "number" ? centimosAImporte(delta) : null,
        typeof antes === "number" ? centimosAImporte(antes) : null,
        typeof despues === "number" ? centimosAImporte(despues) : null,
        typeof nota === "string" ? nota : null,
        f.createdAt.toISOString(),
      ];
    }),
  );

  return { csv, filas: pagina.length, truncada };
}
