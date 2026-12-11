/**
 * CUÁNTAS FILAS LLEVA UN VOLCADO, contadas MIENTRAS PASA (PBK). Pura: recibe trozos de bytes y no sabe
 * de dónde vienen.
 *
 * ┌─ POR QUÉ SE CUENTA EL VOLCADO Y NO LA BASE ───────────────────────────────────────────────────────┐
 * │ La prueba semanal compara las filas de la base restaurada con las que había AL VOLCAR, medidas en │
 * │ la MISMA transacción que el volcado. `mariadb-dump --single-transaction` abre su propia            │
 * │ instantánea y MariaDB no deja compartirla con otra conexión: un `COUNT(*)` desde otra, un segundo │
 * │ antes o después, ve otro mundo (el worker escribe Jobs y ledgers a cualquier hora). Las filas que │
 * │ el volcado ESCRIBE son exactamente las de su instantánea, así que se cuentan ahí, al pasar.        │
 * └─────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * El formato es el de `mariadb-dump` con `--extended-insert` (el de siempre), en sus dos formas: la de
 * 10.x, una sentencia por línea (`INSERT INTO \`Tabla\` VALUES (…),(…);`), y la de 11.x, con la cabecera
 * sola en su línea y una fila por línea (`INSERT INTO \`Tabla\` VALUES` + salto + `(…),` + salto…). En
 * las dos la sentencia termina en el `;` de fuera de las cadenas. Una fila es un paréntesis que se abre
 * FUERA de una cadena a profundidad cero. Las cadenas van entre comillas simples con escapes de barra invertida (`\'`, `\\`;
 * un salto de línea dentro de un valor sale como `\n`, nunca como salto real). Un `''` doblado también
 * funciona: cierra y vuelve a abrir la cadena. Los binarios, con `--hex-blob`, son `0x…`.
 *
 * Las tablas vacías también cuentan (con 0): se apuntan al ver su `CREATE TABLE`. Y el volcado solo es
 * COMPLETO si se vio la última línea de `mariadb-dump` (`-- Dump completed`): uno que se corta a medias
 * no la escribe, aunque el proceso no llegue a dar un código de error.
 */

/** La marca de la línea del recuento, que se añade AL FINAL del volcado (un comentario para `mariadb`). */
export const MARCA_RECUENTO = "-- recuento-copia ";

/** La última línea que escribe `mariadb-dump` cuando termina bien. */
const MARCA_COMPLETO = "-- Dump completed";

const INSERT = "INSERT INTO `";
/** La cabecera de 10.x, con las filas en la misma línea. */
const FIN_CABECERA_INSERT = "` VALUES ";
/** La cabecera de 11.x, sola en su línea (las filas empiezan en la siguiente). */
const FIN_CABECERA_INSERT_SOLA = "` VALUES";
const PUNTO_Y_COMA = 0x3b;
const CREATE = "CREATE TABLE `";
/** Una línea que no es un INSERT se decide con sus primeros bytes; el resto se salta sin guardarlo. */
const MAX_CABECERA = 512;

const SALTO = 0x0a;
const COMILLA = 0x27;
const BARRA = 0x5c;
const ABRE = 0x28;
const CIERRA = 0x29;

export interface Recuento {
  version: 1;
  /** Filas por tabla, también las vacías. */
  tablas: Record<string, number>;
}

export class ContadorVolcado {
  private readonly tablas = new Map<string, number>();
  private completo = false;
  private modo: "inicio" | "filas" | "saltar" = "inicio";
  private cabecera = "";
  private tabla = "";
  private enCadena = false;
  private escape = false;
  private profundidad = 0;

  /** Procesa un trozo del volcado (los trozos pueden cortar una línea, una cadena o un escape por la mitad). */
  empujar(trozo: Uint8Array): void {
    for (let i = 0; i < trozo.length; i++) {
      const b = trozo[i]!;
      if (this.modo === "filas") {
        this.byteDeFilas(b);
      } else if (this.modo === "saltar") {
        if (b === SALTO) this.nuevaLinea();
      } else if (b === SALTO) {
        this.finDeLinea();
      } else {
        this.cabecera += String.fromCharCode(b);
        this.decidir();
      }
    }
  }

  /** Lo contado. `completo` = se vio el final de `mariadb-dump`. */
  resultado(): { recuento: Recuento; completo: boolean } {
    if (this.modo === "inicio" && this.cabecera) this.finDeLinea();
    return {
      recuento: { version: 1, tablas: Object.fromEntries(this.tablas) },
      completo: this.completo,
    };
  }

  private nuevaLinea(): void {
    this.modo = "inicio";
    this.cabecera = "";
  }

  /** En modo inicio, con cada byte: ¿es ya la cabecera de un INSERT? ¿o una línea que no interesa? */
  private decidir(): void {
    const c = this.cabecera;
    if (c.startsWith(INSERT) && c.endsWith(FIN_CABECERA_INSERT)) {
      this.empezarFilas(c.slice(INSERT.length, -FIN_CABECERA_INSERT.length));
    } else if (c.length >= MAX_CABECERA) {
      this.anotarLinea(c);
      this.modo = "saltar";
    }
  }

  private finDeLinea(): void {
    const c = this.cabecera;
    this.nuevaLinea();
    if (c.startsWith(INSERT) && c.endsWith(FIN_CABECERA_INSERT_SOLA)) {
      this.empezarFilas(c.slice(INSERT.length, -FIN_CABECERA_INSERT_SOLA.length));
    } else {
      this.anotarLinea(c);
    }
  }

  private empezarFilas(tabla: string): void {
    this.tabla = tabla;
    if (!this.tablas.has(tabla)) this.tablas.set(tabla, 0);
    this.modo = "filas";
    this.enCadena = false;
    this.escape = false;
    this.profundidad = 0;
  }

  /** Una línea entera (o su principio) que no es un INSERT: ¿un CREATE TABLE? ¿el final del volcado? */
  private anotarLinea(linea: string): void {
    if (linea.startsWith(CREATE)) {
      const fin = linea.indexOf("`", CREATE.length);
      if (fin > CREATE.length) {
        const nombre = linea.slice(CREATE.length, fin);
        if (!this.tablas.has(nombre)) this.tablas.set(nombre, 0);
      }
    } else if (linea.startsWith(MARCA_COMPLETO)) {
      this.completo = true;
    }
  }

  private byteDeFilas(b: number): void {
    if (this.enCadena) {
      if (this.escape) this.escape = false;
      else if (b === BARRA) this.escape = true;
      else if (b === COMILLA) this.enCadena = false;
      return;
    }
    if (b === COMILLA) {
      this.enCadena = true;
    } else if (b === ABRE) {
      if (this.profundidad === 0)
        this.tablas.set(this.tabla, (this.tablas.get(this.tabla) ?? 0) + 1);
      this.profundidad++;
    } else if (b === CIERRA) {
      if (this.profundidad > 0) this.profundidad--;
    } else if (b === PUNTO_Y_COMA && this.profundidad === 0) {
      // Fin de la sentencia. Lo que queda de la línea (el salto) lo recoge el modo inicio.
      this.nuevaLinea();
    }
  }
}

/** La línea del recuento que se añade al final del volcado. */
export function lineaRecuento(recuento: Recuento): string {
  return `\n${MARCA_RECUENTO}${JSON.stringify(recuento)}\n`;
}

/**
 * El recuento de la COLA de un volcado (sus últimos bytes, como texto), o `null` si no lo lleva o está mal
 * formado. Se busca la ÚLTIMA línea con la marca.
 */
export function leerRecuento(cola: string): Recuento | null {
  const i = cola.lastIndexOf(MARCA_RECUENTO);
  if (i === -1) return null;
  const fin = cola.indexOf("\n", i);
  const json = cola.slice(i + MARCA_RECUENTO.length, fin === -1 ? undefined : fin);
  try {
    const r: unknown = JSON.parse(json);
    if (
      typeof r === "object" &&
      r !== null &&
      (r as { version?: unknown }).version === 1 &&
      typeof (r as { tablas?: unknown }).tablas === "object" &&
      (r as { tablas?: unknown }).tablas !== null &&
      Object.values((r as { tablas: object }).tablas).every(
        (n) => typeof n === "number" && Number.isInteger(n) && n >= 0,
      )
    ) {
      return r as Recuento;
    }
  } catch {
    // mal formado: se trata como si no estuviera
  }
  return null;
}
