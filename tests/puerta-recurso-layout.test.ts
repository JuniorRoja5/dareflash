/**
 * LA PUERTA VA EN EL LAYOUT DEL ARMAZÓN, Y ANTES DE NADA (PQA, punto 3) — estructural.
 *
 * Un perfil inexistente, borrado o suspendido respondía 200: el `loading.tsx` del armazón `(shell)`
 * manda la respuesta antes de que la página llame a `notFound()` (ver `puerta-recurso`). La puerta solo
 * sirve si la llama el layout de ESE armazón (por encima del Suspense) y con `await`: un layout anidado
 * queda por debajo y da 200 igual (medido), y sin `await` la promesa rechazada no para nada. Y la página
 * tiene que pedir el perfil por la MISMA función con `cache()`, o la puerta costaría una consulta más.
 *
 * Por AST (los comentarios no cuentan). Para romperlo: quitar el `await` de la llamada, moverla debajo
 * de `getCurrentUser`, o volver a `perfilPublicoPorUsername` en la página: rojo con su motivo.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..");
const LAYOUT = "src/app/(app)/(shell)/layout.tsx";
const PERFIL = "src/app/(app)/(shell)/u/[username]/page.tsx";
const RETO = "src/app/(app)/(shell)/retos/[codigo]/page.tsx";
const LOADING = "src/app/(app)/(shell)/loading.tsx";

function fuente(rel: string): ts.SourceFile {
  return ts.createSourceFile(
    rel,
    readFileSync(join(RAIZ, rel), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
}

function exportPorDefecto(sf: ts.SourceFile): ts.FunctionDeclaration {
  const f = sf.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) &&
      (s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ?? false),
  );
  if (!f?.body) throw new Error(`${sf.fileName}: sin export default function`);
  return f;
}

/** Los `await <llamada>(...)` del cuerpo, en orden, con el nombre de lo llamado. */
function awaitsEnOrden(cuerpo: ts.Node): string[] {
  const nombres: string[] = [];
  const visitar = (n: ts.Node): void => {
    if (ts.isAwaitExpression(n) && ts.isCallExpression(n.expression)) {
      const e = n.expression.expression;
      nombres.push(
        ts.isIdentifier(e) ? e.text : e.kind === ts.SyntaxKind.ImportKeyword ? "import" : "?",
      );
    }
    ts.forEachChild(n, visitar);
  };
  visitar(cuerpo);
  return nombres;
}

/** Llamadas (con o sin `await`) a un identificador. */
function llamadasA(nodo: ts.Node, nombre: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const visitar = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === nombre) {
      out.push(n);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(nodo);
  return out;
}

describe("la puerta del recurso en el armazón", () => {
  it("el armazón tiene el loading.tsx que obliga a esto (si se quita, este test se revisa)", () => {
    expect(() => readFileSync(join(RAIZ, LOADING))).not.toThrow();
  });

  it("el layout del armazón llama a la puerta con await y antes de cualquier otra cosa", () => {
    const cuerpo = exportPorDefecto(fuente(LAYOUT)).body!;
    const llamadas = llamadasA(cuerpo, "puertaDelRecurso");
    expect(llamadas, "una sola llamada a puertaDelRecurso").toHaveLength(1);
    expect(ts.isAwaitExpression(llamadas[0]!.parent), "la llamada va con await").toBe(true);
    // Lo único que puede ir antes es el `await import(...)` que la trae.
    const orden = awaitsEnOrden(cuerpo).filter((n) => n !== "import");
    expect(orden[0], "lo primero que se espera es la puerta").toBe("puertaDelRecurso");
  });

  it("la página del perfil pide el perfil por la función compartida (cache), no por el servicio", () => {
    const sf = fuente(PERFIL);
    const cuerpo = exportPorDefecto(sf).body!;
    expect(llamadasA(cuerpo, "perfilDeLaPeticion")).toHaveLength(1);
    expect(llamadasA(sf, "perfilPublicoPorUsername")).toHaveLength(0);
  });

  it("y la del reto, el reto por la suya (punto 6)", () => {
    const sf = fuente(RETO);
    const cuerpo = exportPorDefecto(sf).body!;
    expect(llamadasA(cuerpo, "retoDeLaPeticion")).toHaveLength(1);
    expect(llamadasA(sf, "resolverRetoDetalle")).toHaveLength(0);
  });
});
