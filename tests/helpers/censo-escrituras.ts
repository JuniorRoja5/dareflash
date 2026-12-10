/**
 * EL CENSO DE ESCRITURAS DE UNA COLUMNA, CON EL COMPROBADOR DE TIPOS (PCK2).
 *
 * Las columnas que crecen con cada función nueva (`Job.type`, `Notification.tipo`, `AuditLog.action`, los
 * `refType` de los ledgers) no llevan CHECK: cada valor nuevo obligaría a una migración. Su red es esta:
 * cada sitio del código que escribe la columna con Prisma (`create`, `createMany`, `upsert`, `update`,
 * `updateMany` sobre su delegado) se localiza por AST y se le pregunta a TypeScript QUÉ TIPO tiene el
 * valor. Tiene que ser uno o varios LITERALES, todos de la unión de la constante. Un `string` (un
 * parámetro sin tipar, un valor que viene de fuera) no vale aunque hoy lleve un valor bueno: es
 * justamente lo que dejaría pasar uno malo mañana.
 *
 * Por tipo y no por texto: un `const X = "FOO"` en otro fichero, un objeto `data` que se construye antes
 * de la llamada o un ternario entre dos constantes se resuelven igual. Lo que no se ve en el texto, se ve
 * en el tipo.
 */
import path from "node:path";

import ts from "typescript";

const RAIZ = path.join(__dirname, "..", "..");

let programa: ts.Program | null = null;

/** El programa de `tsconfig.json` (el de `src/`), construido una vez por proceso. */
export function programaSrc(): ts.Program {
  if (programa) return programa;
  const config = ts.readConfigFile(path.join(RAIZ, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, RAIZ);
  programa = ts.createProgram({
    rootNames: parsed.fileNames.filter((f) => f.includes("/src/") || f.includes("/scripts/")),
    options: { ...parsed.options, noEmit: true },
  });
  return programa;
}

export interface Escritura {
  /** `src/…:línea`. */
  donde: string;
  /** `fichero#función` que la contiene (la más cercana con nombre), para eximir por nombre y no por línea. */
  funcion: string;
  /** Los valores literales que puede tener; `null` si el tipo no es una unión de literales. */
  valores: string[] | null;
  /** El tipo, tal como lo escribe TypeScript (para el mensaje). */
  tipo: string;
}

/** `fichero#función` del nodo: la función con nombre más cercana que lo contiene. */
function funcionDe(nodo: ts.Node): string {
  const sf = nodo.getSourceFile();
  const fichero = path.relative(RAIZ, sf.fileName).replace(/\\/g, "/");
  for (let n: ts.Node | undefined = nodo.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) {
      return `${fichero}#${n.name.getText()}`;
    }
    if (
      (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
      ts.isVariableDeclaration(n.parent) &&
      ts.isIdentifier(n.parent.name)
    ) {
      return `${fichero}#${n.parent.name.text}`;
    }
  }
  return `${fichero}#(módulo)`;
}

const METODOS = new Set(["create", "createMany", "upsert", "update", "updateMany"]);

/** Los literales de cadena de un tipo; `null` si alguna parte no lo es (`string`, `any`…). */
function literales(t: ts.Type): string[] | null {
  const partes = t.isUnion() ? t.types : [t];
  const fuera: string[] = [];
  for (const p of partes) {
    if (p.isStringLiteral()) fuera.push(p.value);
    else if (p.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) continue;
    else return null;
  }
  return fuera;
}

/**
 * Cada escritura de `campo` en el modelo cuyo delegado de Prisma es `delegado` (p. ej. `notification`).
 * Mira el `data` de create/update/createMany y el `create`/`update` de upsert.
 */
export function escriturasDe(delegado: string, campo: string): Escritura[] {
  const p = programaSrc();
  const checker = p.getTypeChecker();
  const fuera: Escritura[] = [];

  const apuntar = (nodo: ts.Node, objeto: ts.Expression) => {
    const sf = nodo.getSourceFile();
    const donde = () =>
      `${path.relative(RAIZ, sf.fileName).replace(/\\/g, "/")}:${sf.getLineAndCharacterOfPosition(nodo.getStart()).line + 1}`;
    // Un objeto escrito ahí mismo: se mira la EXPRESIÓN del valor. El tipo de la propiedad sale
    // ensanchado a `string` (el contexto de Prisma la tipa así), y un literal escrito en línea se vería
    // como `string`; el de la expresión conserva el literal, la constante o la unión de un ternario.
    const literalesDe = (o: ts.Expression): Escritura | "sin-campo" | null => {
      if (ts.isArrayLiteralExpression(o)) {
        // createMany con las filas escritas ahí: la unión de lo que lleva cada una.
        const filas = o.elements.map((e) => literalesDe(e));
        if (filas.some((f) => f === null)) return null;
        const conCampo = filas.filter((f): f is Escritura => f !== "sin-campo");
        if (conCampo.length === 0) return "sin-campo";
        const valores = conCampo.some((f) => f.valores === null)
          ? null
          : [...new Set(conCampo.flatMap((f) => f.valores!))];
        return {
          donde: donde(),
          funcion: funcionDe(nodo),
          valores,
          tipo: conCampo.map((f) => f.tipo).join(" | "),
        };
      }
      if (!ts.isObjectLiteralExpression(o)) return null;
      const q = o.properties.find(
        (x): x is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
          (ts.isPropertyAssignment(x) || ts.isShorthandPropertyAssignment(x)) &&
          x.name.getText() === campo,
      );
      if (!q) {
        // Con un spread (`...datos`) el campo puede venir de dentro: que lo resuelva el tipo.
        return o.properties.some((x) => ts.isSpreadAssignment(x)) ? null : "sin-campo";
      }
      const expr = ts.isPropertyAssignment(q) ? q.initializer : q.name;
      const tp = checker.getTypeAtLocation(expr);
      return {
        donde: donde(),
        funcion: funcionDe(nodo),
        valores: literales(tp),
        tipo: checker.typeToString(tp),
      };
    };
    const directo = literalesDe(objeto);
    if (directo === "sin-campo") return;
    if (directo) {
      fuera.push(directo);
      return;
    }
    let t = checker.getTypeAtLocation(objeto);
    // createMany: `data` es un array (o una fila suelta).
    if (checker.isArrayType(t)) t = checker.getTypeArguments(t as ts.TypeReference)[0]!;
    const partes = t.isUnion() ? t.types : [t];
    for (const parte of partes) {
      const prop = parte.getProperty(campo);
      if (!prop) continue;
      const tp = checker.getTypeOfSymbolAtLocation(prop, objeto);
      fuera.push({
        donde: donde(),
        funcion: funcionDe(nodo),
        valores: literales(tp),
        tipo: checker.typeToString(tp),
      });
    }
  };

  for (const sf of p.getSourceFiles()) {
    if (sf.isDeclarationFile || sf.fileName.includes("/generated/")) continue;
    if (!sf.fileName.includes("/src/") && !sf.fileName.includes("/scripts/")) continue;
    const visitar = (n: ts.Node): void => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        METODOS.has(n.expression.name.text) &&
        ts.isPropertyAccessExpression(n.expression.expression) &&
        n.expression.expression.name.text === delegado &&
        n.arguments[0]
      ) {
        const args = checker.getTypeAtLocation(n.arguments[0]);
        const claves = n.expression.name.text === "upsert" ? ["create", "update"] : ["data"];
        for (const clave of claves) {
          const prop = args.getProperty(clave);
          if (!prop) continue;
          // El nodo del valor, para que el tipo sea el de ESA expresión (con sus literales).
          const valor = ts.isObjectLiteralExpression(n.arguments[0])
            ? n.arguments[0].properties.find(
                (q): q is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
                  (ts.isPropertyAssignment(q) || ts.isShorthandPropertyAssignment(q)) &&
                  q.name.getText() === clave,
              )
            : undefined;
          const expr = valor
            ? ts.isPropertyAssignment(valor)
              ? valor.initializer
              : valor.name
            : n.arguments[0];
          apuntar(n, expr);
        }
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return fuera;
}

/**
 * Lo mismo, pero en las LLAMADAS a una función que escribe la columna por dentro (el primitivo del
 * ledger: `applyWallet(db, { refType })`). El primitivo reenvía lo que le dan; quien decide el valor es
 * quien llama, y es a quien se censa. `indice` es la posición del objeto en los argumentos.
 */
export function escriturasEnLlamadas(funcion: string, indice: number, campo: string): Escritura[] {
  const p = programaSrc();
  const checker = p.getTypeChecker();
  const fuera: Escritura[] = [];
  for (const sf of p.getSourceFiles()) {
    if (sf.isDeclarationFile || sf.fileName.includes("/generated/")) continue;
    if (!sf.fileName.includes("/src/") && !sf.fileName.includes("/scripts/")) continue;
    const visitar = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.arguments[indice]) {
        const nombre = ts.isIdentifier(n.expression)
          ? n.expression.text
          : ts.isPropertyAccessExpression(n.expression)
            ? n.expression.name.text
            : null;
        if (nombre === funcion) {
          const arg = n.arguments[indice];
          const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
          const donde = `${path.relative(RAIZ, sf.fileName).replace(/\\/g, "/")}:${line + 1}`;
          let tp: ts.Type | null = null;
          if (ts.isObjectLiteralExpression(arg)) {
            const q = arg.properties.find(
              (x): x is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
                (ts.isPropertyAssignment(x) || ts.isShorthandPropertyAssignment(x)) &&
                x.name.getText() === campo,
            );
            if (q)
              tp = checker.getTypeAtLocation(ts.isPropertyAssignment(q) ? q.initializer : q.name);
            else if (!arg.properties.some((x) => ts.isSpreadAssignment(x))) tp = null;
            else {
              const prop = checker.getTypeAtLocation(arg).getProperty(campo);
              if (prop) tp = checker.getTypeOfSymbolAtLocation(prop, arg);
            }
          } else {
            const prop = checker.getTypeAtLocation(arg).getProperty(campo);
            if (prop) tp = checker.getTypeOfSymbolAtLocation(prop, arg);
          }
          if (tp) {
            fuera.push({
              donde,
              funcion: funcionDe(n),
              valores: literales(tp),
              tipo: checker.typeToString(tp),
            });
          }
        }
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return fuera;
}
