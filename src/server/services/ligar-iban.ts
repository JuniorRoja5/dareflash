/**
 * «UN IBAN, UNA CUENTA» (PV4), EN UN SOLO SITIO (PRS) — server-only.
 *
 * Liga una cuenta bancaria (por sus huellas, `huellasIban`) a una cuenta de RevolFlash, o dice que ya es
 * de otra. Lo usan guardar y reemplazar un método (`metodos-pago`) y el relleno de las huellas de antes
 * de la PV4 (`titular-verificado`). Nadie más escribe en `IbanHuella` salvo el admin que desliga
 * (`iban-panel`), y nadie más calcula una huella (lo vigila `tests/huellas-iban-censo`).
 *
 * ┌─ LAS HUELLAS, EN PLURAL ──────────────────────────────────────────────────────────────────────┐
 * │ La primera es la de la clave de huella ACTUAL; las demás, las de las claves retiradas          │
 * │ (`PAGOS_HUELLA_SECRETS_ANTERIORES`), que no se quitan nunca: una fila ligada con una de ellas  │
 * │ no se puede recalcular (el IBAN no se guarda) y tiene que seguir mandando.                     │
 * │                                                                                                 │
 * │ Devuelve LA HUELLA CON LA QUE EL IBAN ESTÁ LIGADO, que es la que el método guarda en            │
 * │ `ibanHuella`: así los que comparan una fila con otra (el panel de titulares, la revalidación,  │
 * │ desligar) siguen comparando huellas iguales sin calcular nada. Y por eso un IBAN tiene UNA fila │
 * │ en `IbanHuella`: si ya está ligado con una huella vieja, no se le añade la nueva.               │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────┘
 */
import "server-only";

import { Prisma } from "@/generated/prisma/client";

export interface IbanLigadoA {
  cuenta: "ESTA" | "OTRA";
  /** La huella de la fila de `IbanHuella` que manda: la que guarda el método. */
  huella: string;
}

/**
 * SIN CLAVES RETIRADAS (lo normal), el camino de siempre: `INSERT IGNORE` y, solo si no entró, una
 * lectura BLOQUEANTE. Si otra cuenta está dando de alta el mismo IBAN en este instante, el INSERT espera
 * a que confirme (la clave primaria es la huella) y la lectura ve quién ganó. Va antes de cualquier
 * lectura normal de la transacción, así que la instantánea no se ha tomado todavía y la lectura no
 * tropieza con el 1020. Un IBAN nuevo cuesta UNA consulta.
 *
 * CON CLAVES RETIRADAS, primero UNA lectura bloqueante de todas las huellas (`IN`): si el IBAN ya está
 * ligado con cualquiera de ellas, manda esa fila y no se escribe nada. Si no, el mismo `INSERT IGNORE` con
 * la huella actual. Una consulta más que lo normal, como mucho. Dos altas simultáneas del mismo IBAN
 * pueden chocar aquí en un 1213 (las dos esperan al hueco del índice): quien llama reintenta.
 */
export async function ligarIban(
  tx: Prisma.TransactionClient,
  entrada: {
    huellas: readonly [string, ...string[]];
    userId: string;
    pista: string;
    ahora: Date;
  },
): Promise<IbanLigadoA> {
  const [actual, ...anteriores] = entrada.huellas;
  if (anteriores.length > 0) {
    const ligados = await tx.$queryRaw<Array<{ huella: string; userId: string }>>`
      SELECT \`huella\`, \`userId\` FROM \`IbanHuella\`
       WHERE \`huella\` IN (${Prisma.join(entrada.huellas)}) LOCK IN SHARE MODE`;
    if (ligados.length > 0) {
      const deOtra = ligados.find((l) => l.userId !== entrada.userId);
      if (deOtra) return { cuenta: "OTRA", huella: deOtra.huella };
      // De esta cuenta: la de la clave más nueva con la que está (el orden de `huellas`).
      const huella = entrada.huellas.find((h) => ligados.some((l) => l.huella === h))!;
      return { cuenta: "ESTA", huella };
    }
  }
  const insertadas =
    await tx.$executeRaw`INSERT IGNORE INTO \`IbanHuella\` (\`huella\`, \`userId\`, \`pista\`, \`creadaEn\`)
    VALUES (${actual}, ${entrada.userId}, ${entrada.pista}, ${entrada.ahora})`;
  if (insertadas === 1) return { cuenta: "ESTA", huella: actual };
  const [ligado] = await tx.$queryRaw<Array<{ userId: string }>>`
    SELECT \`userId\` FROM \`IbanHuella\` WHERE \`huella\` = ${actual} LOCK IN SHARE MODE`;
  return { cuenta: ligado?.userId === entrada.userId ? "ESTA" : "OTRA", huella: actual };
}
