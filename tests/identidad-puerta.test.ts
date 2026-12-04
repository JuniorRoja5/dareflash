/**
 * NADIE CREA UNA PARTICIPACIÓN, UN MÉTODO DE PAGO O UNA RETIRADA SIN PASAR POR LA PUERTA (PV1, 4 dic).
 *
 * Censo por AST sobre `src` (sin comentarios: un docblock que nombra la puerta no cuenta), como el de
 * `mutatingRoute` en `route-csrf`:
 *
 *  1. Cada escritura vive en SU fichero, y solo ahí: `.submission.create(` en `participacion.ts`,
 *     `.paymentMethod.create(` en `metodos-pago.ts`, `.withdrawal.create(` en `retirada.ts`. Ninguna ruta
 *     de `src/app/api`, ni otro servicio, escribe esas filas por su cuenta (tampoco con SQL crudo).
 *  2. La función de primer nivel que contiene cada escritura llama a su puerta en su propio cuerpo.
 *  3. Las puertas son una: `motivoDeBloqueoDelReto` y `rechazoDeIdentidad` llaman a
 *     `puedeParticiparPorIdentidad` / `puedeCobrar`, y las dos a `habilitacionIdentidad`.
 *  4. (Revisión del 4 dic) Las dos formas de escribir sin que se lea `.submission.create(`:
 *     - con corchetes, `db["submission"].create(…)`: cuenta como escritura, igual que con punto;
 *     - desestructurando, `const { submission } = db`: prohibido en todo `src`, aunque no llegue a
 *       llamar a `create`. No lo usa nadie (el control lo comprueba), y sacar el delegado de su cliente
 *       es justo lo que deja una escritura fuera del alcance de cualquier censo por nombre.
 *
 * Para romperlo: escribir `.submission.create(` en otro fichero (rojo 1); quitar `puedeCobrar` de
 * `solicitarRetirada` (rojo 2); que `puedeCobrar` decida por su cuenta (rojo 3); pegar
 * `await db["submission"].create({ data: {} })` o `const { submission } = db` en cualquier fichero de
 * `src` (rojo 4, con su nombre).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(process.cwd(), "src");
const rel = (abs: string) => path.relative(process.cwd(), abs).replaceAll("\\", "/");

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** Cada escritura vigilada, su único fichero y la puerta que tiene que llamar quien la hace. */
const VIGILADAS: Record<string, { fichero: string; puerta: string }> = {
  submission: { fichero: "src/server/services/participacion.ts", puerta: "motivoDeBloqueoDelReto" },
  paymentMethod: { fichero: "src/server/services/metodos-pago.ts", puerta: "rechazoDeIdentidad" },
  withdrawal: { fichero: "src/server/services/retirada.ts", puerta: "puedeCobrar" },
};
const OPERACIONES = new Set(["create", "createMany", "upsert"]);
const TABLAS_SQL = /INSERT\s+INTO\s+`?(Submission|PaymentMethod|Withdrawal)`?/i;

const sinComentarios = (sf: ts.SourceFile, n: ts.Node) =>
  ts.createPrinter({ removeComments: true }).printNode(ts.EmitHint.Unspecified, n, sf);

/** La declaración de PRIMER nivel (función o `const x = () => …`) que contiene al nodo. */
function primerNivel(n: ts.Node): { nombre: string; nodo: ts.Node } {
  let actual: ts.Node = n;
  while (actual.parent && !ts.isSourceFile(actual.parent)) actual = actual.parent;
  if (ts.isFunctionDeclaration(actual) && actual.name)
    return { nombre: actual.name.text, nodo: actual };
  if (ts.isVariableStatement(actual)) {
    const d = actual.declarationList.declarations[0];
    if (d && ts.isIdentifier(d.name)) return { nombre: d.name.text, nodo: actual };
  }
  return { nombre: "(módulo)", nodo: actual };
}

interface Escritura {
  modelo: string;
  fichero: string;
  funcion: string;
  llamaALaPuerta: boolean;
}

/** El modelo vigilado al que apunta `x.modelo` o `x["modelo"]`, o `null`. */
function modeloDe(n: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(n) && n.name.text in VIGILADAS) return n.name.text;
  if (
    ts.isElementAccessExpression(n) &&
    ts.isStringLiteralLike(n.argumentExpression) &&
    n.argumentExpression.text in VIGILADAS
  ) {
    return n.argumentExpression.text;
  }
  return null;
}

function censar(): { escrituras: Escritura[]; sql: string[]; desestructurados: string[] } {
  const escrituras: Escritura[] = [];
  const sql: string[] = [];
  const desestructurados: string[] = [];
  for (const abs of ficheros(RAIZ)) {
    const fichero = rel(abs);
    const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
    const visitar = (n: ts.Node): void => {
      const modelo =
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        OPERACIONES.has(n.expression.name.text)
          ? modeloDe(n.expression.expression)
          : null;
      if (modelo) {
        const { nombre, nodo } = primerNivel(n);
        const puerta = VIGILADAS[modelo]!.puerta;
        escrituras.push({
          modelo,
          fichero,
          funcion: nombre,
          llamaALaPuerta: new RegExp(`\\b${puerta}\\s*\\(`).test(sinComentarios(sf, nodo)),
        });
      }
      if (
        ts.isNoSubstitutionTemplateLiteral(n) ||
        ts.isTemplateExpression(n) ||
        ts.isStringLiteral(n)
      ) {
        if (TABLAS_SQL.test(n.getText(sf))) sql.push(fichero);
      }
      // `{ submission }` o `{ submission: alias }` sacado de un objeto, en cualquier sitio.
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const clave = (n.propertyName ?? n.name).getText(sf).replace(/^["']|["']$/g, "");
        if (clave in VIGILADAS) desestructurados.push(`${fichero}: ${clave}`);
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return { escrituras, sql, desestructurados };
}

/** El cuerpo, sin comentarios, de una función de primer nivel de un fichero. */
function cuerpo(fichero: string, funcion: string): string {
  const abs = path.join(process.cwd(), fichero);
  const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === funcion) return sinComentarios(sf, s);
  }
  throw new Error(`no existe ${funcion} en ${fichero}`);
}

describe("la puerta de identidad no se puede saltar", () => {
  const { escrituras, sql, desestructurados } = censar();

  it("el detector ve las escrituras de siempre (control)", () => {
    expect(escrituras.map((e) => `${e.fichero}:${e.funcion}:${e.modelo}`).sort()).toEqual(
      [
        "src/server/services/participacion.ts:iniciarParticipacion:submission",
        "src/server/services/metodos-pago.ts:guardarMetodoPago:paymentMethod",
        "src/server/services/metodos-pago.ts:reemplazarMetodoPago:paymentMethod",
        "src/server/services/retirada.ts:solicitarRetirada:withdrawal",
      ].sort(),
    );
  });

  it("cada escritura vive en SU fichero, y en ningún otro (tampoco con SQL crudo)", () => {
    expect(escrituras.filter((e) => e.fichero !== VIGILADAS[e.modelo]!.fichero)).toEqual([]);
    expect(sql, "un INSERT a mano en una de esas tablas").toEqual([]);
  });

  it("nadie saca el delegado de esos modelos de su cliente (desestructurando)", () => {
    expect(desestructurados, "un `{ submission }` sacado de un objeto").toEqual([]);
  });

  it("y la función que escribe llama a su puerta", () => {
    expect(escrituras.filter((e) => !e.llamaALaPuerta)).toEqual([]);
  });

  it("las puertas son UNA: todas acaban en `habilitacionIdentidad`", () => {
    expect(cuerpo("src/server/services/participacion.ts", "motivoDeBloqueoDelReto")).toMatch(
      /\bpuedeParticiparPorIdentidad\s*\(/,
    );
    expect(cuerpo("src/server/services/metodos-pago.ts", "rechazoDeIdentidad")).toMatch(
      /\bpuedeCobrar\s*\(/,
    );
    for (const f of ["puedeCobrar", "puedeParticiparPorIdentidad"]) {
      expect(cuerpo("src/server/identidad-verificada.ts", f), f).toMatch(
        /\bhabilitacionIdentidad\s*\(/,
      );
    }
  });
});
