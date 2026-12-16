/**
 * SOLO `aplicarAprobacion` ESCRIBE LA APROBACIÓN, Y EL JOB SOLO LLEVA SU ID (PV2, 4 dic).
 *
 * Censo por AST sobre `src`, como el de la puerta (`identidad-puerta`):
 *
 *  1. `identidadAprobadaId`, `identidadAprobadaEntorno`, `nombreVerificadoCifrado` e
 *     `identidadDuplicadaEn` (PDC) solo se ESCRIBEN
 *     dentro de `aplicarAprobacion` (`services/verificacion-sincronizar`). Cuenta como escritura:
 *     una propiedad con ese nombre en un objeto (con su valor, o abreviada, o entre corchetes) que no
 *     sea un `select` (`: true`); una asignación `x.campo = …` o `x["campo"] = …`; y un UPDATE/INSERT
 *     en SQL crudo que la nombre. Leerla (`select`, `fila.campo`) no cuenta.
 *  2. Todo Job `VERIFICACION_SINCRONIZAR` que se crea en `src` lleva un payload con UNA sola clave,
 *     `verificacionId`: el cuerpo del webhook (la decisión con el documento) no puede colarse.
 *
 * Para romperlo: escribir `identidadAprobadaId: x` en otro sitio, o `u["nombreVerificadoCifrado"] = x`
 * (rojo 1); añadir `estado` o el cuerpo al payload (rojo 2).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(process.cwd(), "src");
const rel = (abs: string) => path.relative(process.cwd(), abs).replaceAll("\\", "/");
const CAMPOS = new Set([
  "identidadAprobadaId",
  "identidadAprobadaEntorno",
  "nombreVerificadoCifrado",
  // PDC: el bloqueo por documento en otra cuenta viva. Lo pone y lo quita la aprobación; nadie más.
  "identidadDuplicadaEn",
]);
const UNICO = {
  fichero: "src/server/services/verificacion-sincronizar.ts",
  funcion: "aplicarAprobacion",
};
/**
 * Las excepciones, CERRADAS y con su porqué: objetos con esos nombres que no van a la base de datos.
 *  - `FILA_SIN_IDENTIDAD` (la puerta): el valor de «una cuenta sin nada verificado», con los campos a
 *    `null`, para decidir cuando no hay fila que leer. No se escribe en ningún sitio.
 */
const EXCEPCIONES = new Set(["src/lib/identidad-verificada.ts#FILA_SIN_IDENTIDAD"]);

/**
 * LA ROTACIÓN DE `PAGOS_SECRET` (PRS): reescribe el MISMO nombre cifrado con la clave nueva, con un
 * UPDATE condicionado a que la fila siga teniendo el cifrado que leyó. No aprueba nada. Solo ese campo y
 * solo esa función: cualquier otro campo de la aprobación escrito ahí sigue siendo rojo.
 */
const esRecifrado = (e: { fichero: string; funcion: string; campo: string }) =>
  e.fichero === "src/server/services/rotacion-pagos.ts" &&
  e.funcion === "reescribirNombreCifrado" &&
  e.campo === "nombreVerificadoCifrado";

/** La constante que contiene al nodo (`fichero#NOMBRE`), si la hay. */
function constanteDe(n: ts.Node, fichero: string): string | null {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return `${fichero}#${p.name.text}`;
  }
  return null;
}

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** La función con nombre más cercana que contiene al nodo. */
function funcionDe(n: ts.Node): string {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name)
      return p.name.getText();
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer) {
      if (ts.isArrowFunction(p.initializer) || ts.isFunctionExpression(p.initializer))
        return p.name.text;
    }
  }
  return "(módulo)";
}

/** El nombre de una propiedad (`a`, `"a"`, `["a"]`), o null si es calculado de otra forma. */
function nombreDe(n: ts.PropertyName, sf: ts.SourceFile): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) return n.text;
  if (ts.isComputedPropertyName(n) && ts.isStringLiteralLike(n.expression))
    return n.expression.text;
  return n.getText(sf);
}

interface Sitio {
  fichero: string;
  funcion: string;
  campo: string;
  /** ¿El valor escrito es el literal `null`? (solo lo sabe una propiedad `campo: null`). */
  nulo?: true;
}

/**
 * BORRAR LA CUENTA (PBC): la fila se anonimiza y la aprobación se BORRA —los tres campos a `null`—. No
 * aprueba nada: solo esa función y solo el literal `null`; cualquier otro valor escrito ahí es rojo.
 */
const esBorradoDeCuenta = (e: Sitio) =>
  e.fichero === "src/server/services/baja-cuenta.ts" &&
  e.funcion === "borrarCuenta" &&
  e.nulo === true;

/**
 * LOS FILTROS DEL PANEL (PDC): `identidadDuplicadaEn` aparece en el `where` de las incidencias y del
 * resumen diario. Es una LECTURA con forma de objeto; solo esas dos funciones y solo ese campo.
 */
const esFiltroDelPanel = (e: Sitio) =>
  e.fichero === "src/server/services/verificaciones-panel.ts" &&
  ["filtroVerificaciones", "decididasEnVentana"].includes(e.funcion) &&
  e.campo === "identidadDuplicadaEn";

function censar(): { escrituras: Sitio[]; payloads: { fichero: string; claves: string[] }[] } {
  const escrituras: Sitio[] = [];
  const payloads: { fichero: string; claves: string[] }[] = [];
  for (const abs of ficheros(RAIZ)) {
    const fichero = rel(abs);
    const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
    const visitar = (n: ts.Node): void => {
      // Propiedad en un objeto: `campo: valor`, `campo` abreviado, `"campo": v`, `["campo"]: v`.
      if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) {
        const campo = nombreDe(n.name, sf);
        const esSelect =
          ts.isPropertyAssignment(n) && n.initializer.kind === ts.SyntaxKind.TrueKeyword;
        const exceptuada = EXCEPCIONES.has(constanteDe(n, fichero) ?? "");
        if (campo && CAMPOS.has(campo) && !esSelect && !exceptuada) {
          const nulo =
            ts.isPropertyAssignment(n) && n.initializer.kind === ts.SyntaxKind.NullKeyword;
          escrituras.push({
            fichero,
            funcion: funcionDe(n),
            campo,
            ...(nulo ? { nulo: true as const } : {}),
          });
        }
      }
      // Asignación: `x.campo = …` o `x["campo"] = …`.
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isPropertyAccessExpression(n.left) || ts.isElementAccessExpression(n.left))
      ) {
        const campo = ts.isPropertyAccessExpression(n.left)
          ? n.left.name.text
          : ts.isStringLiteralLike(n.left.argumentExpression)
            ? n.left.argumentExpression.text
            : null;
        if (campo && CAMPOS.has(campo)) escrituras.push({ fichero, funcion: funcionDe(n), campo });
      }
      // SQL crudo que escribe uno de esos campos.
      if (
        ts.isNoSubstitutionTemplateLiteral(n) ||
        ts.isTemplateExpression(n) ||
        ts.isStringLiteral(n)
      ) {
        // `SELECT … FOR UPDATE` BLOQUEA, no escribe (PV4: guardar un método lee la identidad en la misma
        // lectura que bloquea el User): se quita antes de buscar la escritura.
        const t = n.getText(sf).replace(/\bFOR\s+UPDATE\b/gi, "");
        for (const campo of CAMPOS) {
          if (/\b(UPDATE|INSERT)\b/i.test(t) && t.includes(campo)) {
            escrituras.push({ fichero, funcion: funcionDe(n), campo });
          }
        }
      }
      // Un Job de sincronización: su payload.
      if (ts.isObjectLiteralExpression(n)) {
        const tipo = n.properties.find(
          (p): p is ts.PropertyAssignment =>
            ts.isPropertyAssignment(p) && nombreDe(p.name, sf) === "type",
        );
        const esVerificacion =
          tipo &&
          (tipo.initializer.getText(sf) === "TIPO_JOB_VERIFICACION" ||
            tipo.initializer.getText(sf) === '"VERIFICACION_SINCRONIZAR"');
        if (esVerificacion) {
          const payload = n.properties.find(
            (p): p is ts.PropertyAssignment =>
              ts.isPropertyAssignment(p) && nombreDe(p.name, sf) === "payload",
          );
          const claves =
            payload && ts.isObjectLiteralExpression(payload.initializer)
              ? payload.initializer.properties.map((p) =>
                  p.name ? (nombreDe(p.name, sf) ?? "?") : "…",
                )
              : ["(no es un objeto escrito ahí)"];
          payloads.push({ fichero, claves });
        }
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return { escrituras, payloads };
}

describe("solo aplicarAprobacion escribe la aprobación", () => {
  const { escrituras, payloads } = censar();

  it("el detector ve las tres escrituras de `aplicarAprobacion` (control)", () => {
    const dentro = escrituras.filter(
      (e) => e.fichero === UNICO.fichero && e.funcion === UNICO.funcion,
    );
    expect([...new Set(dentro.map((e) => e.campo))].sort()).toEqual([...CAMPOS].sort());
  });

  it("nadie más las escribe", () => {
    expect(
      escrituras.filter(
        (e) =>
          (e.fichero !== UNICO.fichero || e.funcion !== UNICO.funcion) &&
          !esRecifrado(e) &&
          !esBorradoDeCuenta(e) &&
          !esFiltroDelPanel(e),
      ),
    ).toEqual([]);
  });

  it("borrar la cuenta solo los pone a NULL (control: el detector ve los tres)", () => {
    expect([...new Set(escrituras.filter(esBorradoDeCuenta).map((e) => e.campo))].sort()).toEqual(
      [...CAMPOS].sort(),
    );
  });

  it("la rotación de PAGOS_SECRET solo RECIFRA el nombre (control: el detector la ve)", () => {
    expect(escrituras.filter(esRecifrado).map((e) => e.campo)).toContain("nombreVerificadoCifrado");
  });

  it("todo Job de sincronización lleva SOLO { verificacionId }", () => {
    expect(payloads.length, "el detector no ve ningún encolado").toBeGreaterThanOrEqual(2);
    expect(payloads.filter((p) => p.claves.join() !== "verificacionId")).toEqual([]);
  });
});
