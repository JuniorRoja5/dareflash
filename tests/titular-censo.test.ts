/**
 * EL NOMBRE VERIFICADO NO SALE DE DONDE TIENE QUE ESTAR (PV4) — censo por AST.
 *
 * Decisión 4 del 8 dic: la persona NUNCA ve el nombre de su documento (si le roban la cuenta, sería una
 * fuga); solo el admin, en el panel. Aquí se fija:
 *  1. `descifrarNombreVerificado(` se LLAMA solo en tres sitios: el comparador
 *     (`server/titular-verificado`), la lista de titulares del panel (`services/titulares-panel`) y el
 *     detalle de una retirada del panel (`services/retirada-admin`). Su definición vive en
 *     `security/cifrado-pagos`.
 *  2. Nada del lado de la persona —las rutas de métodos de pago y de retiradas, y el monedero— nombra
 *     el nombre verificado ni la función que lo descifra, ni importa los dos servicios del panel.
 * (La forma del DTO propio, sin nombre, la fija `metodos-pago` con un objeto real.)
 *
 * Para romperlo a propósito: llamar a `descifrarNombreVerificado` desde `metodos-pago` o desde una ruta
 * (rojo 1), o pintar `nombreVerificado` en el monedero (rojo 2).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const rel = (p: string) => path.relative(RAIZ, p).replaceAll("\\", "/");

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

/** Ficheros que LLAMAN a `nombre(` o la importan (no un comentario). */
function quienLlama(nombre: string): string[] {
  const salida = new Set<string>();
  for (const abs of ficheros(path.join(RAIZ, "src"))) {
    const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
    const visitar = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === nombre) {
        salida.add(rel(abs));
      }
      // Y quien la IMPORTA, también con alias (`import { nombre as otro }`): llamarla por otro nombre
      // no la saca del censo.
      if (ts.isImportSpecifier(n) && (n.propertyName ?? n.name).text === nombre) {
        salida.add(rel(abs));
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return [...salida].sort();
}

/** Los identificadores de un fichero (sin comentarios ni cadenas). */
function identificadores(abs: string): Set<string> {
  const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
  const ids = new Set<string>();
  const visitar = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) ids.add(n.text);
    if (ts.isStringLiteral(n) && ts.isImportDeclaration(n.parent)) ids.add(`import:${n.text}`);
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return ids;
}

describe("el nombre verificado, censado", () => {
  it("se descifra SOLO en el comparador, la lista de titulares y el detalle de la retirada", () => {
    expect(quienLlama("descifrarNombreVerificado")).toEqual([
      "src/server/services/retirada-admin.ts",
      "src/server/services/titulares-panel.ts",
      "src/server/titular-verificado.ts",
    ]);
  });

  it("el control: el detector ve las llamadas (si no, el de arriba pasaría vacío)", () => {
    expect(quienLlama("descifrarNombreVerificado").length).toBeGreaterThanOrEqual(3);
  });

  it("nada del lado de la persona lo nombra ni importa el panel del titular", () => {
    const lado = [
      ...ficheros(path.join(RAIZ, "src/app/api/metodos-pago")),
      ...ficheros(path.join(RAIZ, "src/app/api/retiradas")),
      ...ficheros(path.join(RAIZ, "src/app/(app)/(shell)/wallet")),
      path.join(RAIZ, "src/server/services/metodos-pago.ts"),
      path.join(RAIZ, "src/server/services/retirada.ts"),
    ];
    expect(lado.length).toBeGreaterThan(5);
    const prohibidos = [
      "descifrarNombreVerificado",
      "nombreVerificadoCifrado",
      "nombreVerificado",
      "nombreVerificadoEnUnaLinea",
      "leerNombreVerificado",
      "import:@/server/services/titulares-panel",
      "import:@/server/services/iban-panel",
    ];
    // LA ÚNICA EXCEPCIÓN: guardar un método lee la columna CIFRADA en la misma lectura que bloquea el
    // `User`, y se la pasa tal cual al comparador (que es quien descifra). No la descifra ni la
    // devuelve.
    const permitido = (f: string, p: string) =>
      f === "src/server/services/metodos-pago.ts" && p === "nombreVerificadoCifrado";
    const fugas = lado.flatMap((abs) => {
      const ids = identificadores(abs);
      return prohibidos
        .filter((p) => ids.has(p) && !permitido(rel(abs), p))
        .map((p) => `${rel(abs)}: ${p}`);
    });
    expect(fugas).toEqual([]);
  });
});
