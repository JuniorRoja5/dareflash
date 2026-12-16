/**
 * EL CENSO DE LA HUELLA Y DEL CIFRADO DE PAGOS (PRS), por AST sobre `src/` (los comentarios no cuentan).
 *
 *  1. LA HUELLA DEL IBAN se calcula en UN sitio (`huellasIban`, en `cifrado-pagos`), y solo la piden los
 *     tres que comprueban «un IBAN, una cuenta»: guardar/reemplazar un método, el relleno de las huellas
 *     de antes de la PV4 y el panel que busca y desliga. Nadie más escribe el dominio `huella-iban.v1`.
 *  2. EN `IbanHuella` SOLO INSERTA `ligarIban` (el helper único), y nadie la actualiza: una huella no se
 *     reescribe nunca. El único otro que la toca es el admin que DESLIGA (borra).
 *  3. LO CIFRADO CON `PAGOS_SECRET` es exactamente lo que el script de rotación recifra: quien llama a
 *     `cifrar…` está en una lista cerrada, y las columnas cifradas del esquema son las de
 *     `TABLAS_ROTADAS`. Un campo cifrado nuevo sin entrar en la rotación es rojo aquí, no un dato
 *     ilegible el día que se quite la clave anterior.
 *
 *  4. LA HUELLA DEL DOCUMENTO (PDC): el dominio `huella-documento.v1` vive solo en `cifrado-pagos`, la
 *     pide solo la sincronización de la verificación (en la decisión de Didit, antes de purgar), y en
 *     `DocumentoHuella` escriben solo `huella-documento` (el reclamo) y el borrado de la cuenta (que
 *     suelta `huellaViva`). Nadie borra una fila: la huella se conserva.
 *
 * Para romperlo: calcular una huella con `createHmac` y el dominio en otro fichero (rojo 1); un
 * `INSERT IGNORE INTO IbanHuella` fuera de `ligar-iban` (rojo 2); cifrar algo nuevo (rojo 3); pedir
 * `huellasDocumento` o escribir en `DocumentoHuella` desde otro sitio, o borrar una fila (rojo 4).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { TABLAS_ROTADAS } from "../src/server/services/rotacion-pagos";

const RAIZ = join(__dirname, "..");
const SRC = join(RAIZ, "src");

function ficheros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return e.name === "generated" ? [] : ficheros(ruta);
    return /\.tsx?$/.test(e.name) ? [ruta] : [];
  });
}

interface Sitio {
  fichero: string;
  linea: number;
}

/** Recorre el AST de cada fichero de `src/` y apunta dónde `pasa(nodo)`. */
function buscar(pasa: (n: ts.Node) => boolean): Sitio[] {
  const sitios: Sitio[] = [];
  for (const ruta of ficheros(SRC)) {
    const sf = ts.createSourceFile(ruta, readFileSync(ruta, "utf8"), ts.ScriptTarget.Latest, true);
    const visitar = (n: ts.Node) => {
      if (pasa(n)) {
        sitios.push({
          fichero: relative(RAIZ, ruta).replaceAll("\\", "/"),
          linea: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
        });
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return sitios;
}

const llamadasA = (nombre: string) =>
  buscar(
    (n) =>
      ts.isCallExpression(n) &&
      ((ts.isIdentifier(n.expression) && n.expression.text === nombre) ||
        (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === nombre)),
  );

const ficherosDe = (s: Sitio[]) => [...new Set(s.map((x) => x.fichero))].sort();
const donde = (s: Sitio[]) => s.map((x) => `${x.fichero}:${x.linea}`).join("\n");

/** El texto de un literal de cadena o de plantilla (con sus huecos como `?`). */
function textoDe(n: ts.Node): string | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) {
    return [n.head.text, ...n.templateSpans.map((s) => `?${s.literal.text}`)].join("");
  }
  return null;
}

describe("1 · la huella del IBAN se calcula en un sitio", () => {
  it("solo `cifrado-pagos` escribe el dominio de la huella", () => {
    const s = buscar((n) => textoDe(n)?.includes("huella-iban.v1") === true);
    expect(ficherosDe(s), donde(s)).toEqual(["src/server/security/cifrado-pagos.ts"]);
  });

  it("piden huellas SOLO los que comprueban «una cuenta bancaria, una cuenta de la app»", () => {
    // Del IBAN guardado antes de Wise: solo el relleno de los métodos de antes de la PV4.
    const s = llamadasA("huellasIban");
    expect(ficherosDe(s), donde(s)).toEqual(["src/server/titular-verificado.ts"]);
    // De lo que escribe el admin en el buscador del panel (cualquier tipo de cuenta, PCI).
    const b = llamadasA("huellasDeBusqueda");
    expect(ficherosDe(b), donde(b)).toEqual(["src/server/services/iban-panel.ts"]);
    // De una cuenta de cualquier tipo (PCI): el alta de un método y el desligado del panel.
    const c = llamadasA("huellasCuenta");
    expect(ficherosDe(c), donde(c)).toEqual([
      "src/server/services/iban-panel.ts",
      "src/server/services/metodos-pago.ts",
    ]);
  });
});

describe("2 · en `IbanHuella` solo inserta el helper, y nadie la reescribe", () => {
  it("el SQL que inserta en `IbanHuella` vive solo en `ligar-iban`", () => {
    const s = buscar((n) => {
      const t = textoDe(n);
      return t !== null && /INSERT[\s\S]*IbanHuella/i.test(t);
    });
    expect(ficherosDe(s), donde(s)).toEqual(["src/server/services/ligar-iban.ts"]);
  });

  it("nadie usa el delegado para crear ni para actualizar (solo `delete`, al desligar)", () => {
    const s = buscar(
      (n) =>
        ts.isPropertyAccessExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "ibanHuella" &&
        !["findUnique", "findFirst", "findMany", "count", "delete"].includes(n.name.text),
    );
    expect(donde(s)).toBe("");
  });

  it("y un `UPDATE` de `IbanHuella` en SQL, tampoco", () => {
    const s = buscar((n) => /UPDATE\s+`?IbanHuella/i.test(textoDe(n) ?? ""));
    expect(donde(s)).toBe("");
  });
});

describe("3 · lo cifrado con PAGOS_SECRET es lo que la rotación recifra", () => {
  it("cifran SOLO el alta de un método (datos de pago) y la sincronización de la identidad (nombre)", () => {
    expect(ficherosDe(llamadasA("cifrarDatoDePago"))).toEqual([
      "src/server/services/metodos-pago.ts",
    ]);
    expect(ficherosDe(llamadasA("cifrarNombreVerificado"))).toEqual([
      "src/server/services/verificacion-sincronizar.ts",
    ]);
    // La primitiva interna no sale de su fichero.
    expect(ficherosDe(llamadasA("cifrar"))).toEqual(["src/server/security/cifrado-pagos.ts"]);
  });

  it("las columnas cifradas del esquema son exactamente las tablas que rota el script", () => {
    const esquema = readFileSync(join(RAIZ, "prisma/schema.prisma"), "utf8");
    const cifradas: string[] = [];
    let modelo = "";
    for (const linea of esquema.split("\n")) {
      const m = /^model (\w+) \{/.exec(linea);
      if (m) modelo = m[1]!;
      const campo = /^\s+(\w+)\s+String/.exec(linea);
      if (campo && /cifrad|datosPago/i.test(campo[1]!)) cifradas.push(`${modelo}.${campo[1]}`);
    }
    expect(cifradas.sort()).toEqual([
      "PaymentMethod.datosPago",
      "User.nombreVerificadoCifrado",
      "Withdrawal.datosPago",
    ]);
    expect([...new Set(cifradas.map((c) => c.split(".")[0]))].sort()).toEqual(
      [...TABLAS_ROTADAS].sort(),
    );
  });
});

describe("4 · la huella del documento (PDC): un sitio la calcula, dos la escriben, nadie la borra", () => {
  it("solo `cifrado-pagos` escribe el dominio, y solo la sincronización la pide", () => {
    const d = buscar((n) => textoDe(n)?.includes("huella-documento.v1") === true);
    expect(ficherosDe(d), donde(d)).toEqual(["src/server/security/cifrado-pagos.ts"]);
    const s = llamadasA("huellasDocumento");
    expect(ficherosDe(s), donde(s)).toEqual(["src/server/services/verificacion-sincronizar.ts"]);
  });

  it("el SQL que escribe en `DocumentoHuella` vive solo en `huella-documento`", () => {
    const s = buscar((n) => {
      const t = textoDe(n);
      return t !== null && /(INSERT|UPDATE|DELETE)[\s\S]*DocumentoHuella/i.test(t);
    });
    expect(ficherosDe(s), donde(s)).toEqual(["src/server/services/huella-documento.ts"]);
  });

  it("por el delegado, solo leer, y soltar `huellaViva` al borrar la cuenta", () => {
    const s = buscar(
      (n) =>
        ts.isPropertyAccessExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "documentoHuella" &&
        !["findUnique", "findFirst", "findMany", "count"].includes(n.name.text),
    );
    expect(
      s.map((x) => x.fichero),
      donde(s),
    ).toEqual(["src/server/services/baja-cuenta.ts"]);
    expect(readFileSync(join(RAIZ, "src/server/services/baja-cuenta.ts"), "utf8")).toContain(
      "tx.documentoHuella.updateMany({ where: { userId }, data: { huellaViva: null } })",
    );
  });
});
