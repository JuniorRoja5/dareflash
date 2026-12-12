/**
 * LAS VARIANTES `*EnTx` DEL LEDGER, SOLO DESDE UNA LISTA CERRADA (PBC, revisión del 12 dic).
 *
 * `applyPointsEnTx`, `applyWalletEnTx` y `applyBoostCreditsEnTx` escriben en un ledger DENTRO de una
 * transacción que ya trae abierta quien las llama, y CONFÍAN en que esa transacción haya bloqueado PRIMERO
 * la fila del `User` (`SELECT … FOR UPDATE`, el orden de cerrojos fijo del ledger). Las de siempre
 * (`applyPoints`…) abren su transacción y bloquean ellas; estas no pueden comprobarlo. Un servicio que las
 * use sin el cerrojo descuadra un saldo o fabrica un deadlock, y un test de ese servicio no tiene por qué
 * verlo.
 *
 * Censo por AST sobre `src`: fuera de `ledger.ts`, el nombre de cualquiera de las tres (un import, una
 * desestructuración de un `import()`, un `ledger.applyWalletEnTx`, un `ledger["applyWalletEnTx"]`) solo
 * puede aparecer en un fichero de `PERMITIDOS`, cada uno con su porqué.
 *
 * Para romperlo: importar `applyWalletEnTx` desde cualquier otro servicio → rojo con el fichero y la línea.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(process.cwd(), "src");
const rel = (abs: string) => path.relative(process.cwd(), abs).replaceAll("\\", "/");

const LEDGER = "src/server/services/ledger.ts";
const NOMBRES = new Set(["applyPointsEnTx", "applyWalletEnTx", "applyBoostCreditsEnTx"]);

/**
 * LOS QUE PUEDEN, cerrada y con su porqué. Entrar aquí exige que la transacción bloquee la fila del `User`
 * con `FOR UPDATE` ANTES de llamarlas (y antes que cualquier otra fila).
 */
const PERMITIDOS: Record<string, string> = {
  "src/server/services/baja-cuenta.ts":
    "el borrado de cuenta deja los tres saldos a 0 en LA MISMA transacción que anonimiza la cuenta; " +
    "su primera sentencia es `SELECT … FROM User … FOR UPDATE` (lo prueban la doble baja concurrente " +
    "y la baja contra un cobro, en `baja-cuenta.test`).",
};

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const abs = path.join(dir, n);
    if (statSync(abs).isDirectory()) return n === "generated" ? [] : ficheros(abs);
    return /\.(ts|tsx)$/.test(n) ? [abs] : [];
  });
}

/** Cada aparición de uno de los nombres: como identificador o como texto literal. */
function apariciones(
  abs: string,
  texto = readFileSync(abs, "utf8"),
): { nombre: string; linea: number }[] {
  const sf = ts.createSourceFile(
    abs,
    texto,
    ts.ScriptTarget.Latest,
    true,
    abs.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const salida: { nombre: string; linea: number }[] = [];
  const visitar = (n: ts.Node) => {
    const nombre =
      ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isPrivateIdentifier(n) ? n.text : null;
    if (nombre && NOMBRES.has(nombre)) {
      salida.push({ nombre, linea: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return salida;
}

const USOS = ficheros(RAIZ)
  .map((abs) => ({ fichero: rel(abs), usos: apariciones(abs) }))
  .filter((f) => f.usos.length > 0);

describe("las variantes *EnTx del ledger solo desde la lista cerrada", () => {
  it("fuera de ledger.ts y de PERMITIDOS, nadie las nombra", () => {
    const fuera = USOS.filter((f) => f.fichero !== LEDGER && !(f.fichero in PERMITIDOS)).flatMap(
      (f) => f.usos.map((u) => `${f.fichero}:${u.linea} ${u.nombre}`),
    );
    expect(fuera).toEqual([]);
  });

  it("el censo ve lo que mira: ledger.ts las define y cada permitido las usa de verdad", () => {
    const enLedger = new Set(USOS.find((f) => f.fichero === LEDGER)?.usos.map((u) => u.nombre));
    expect([...enLedger].sort()).toEqual([...NOMBRES].sort());
    for (const permitido of Object.keys(PERMITIDOS)) {
      // Un permiso que ya nadie usa se quita: si no, la lista crece sola y deja de decir nada.
      expect(
        USOS.some((f) => f.fichero === permitido),
        permitido,
      ).toBe(true);
    }
  });

  it("cada permitido tiene su porqué escrito", () => {
    for (const [fichero, porque] of Object.entries(PERMITIDOS)) {
      expect(porque.length, fichero).toBeGreaterThan(40);
    }
  });

  it("el detector muerde: ve un import, un acceso por propiedad y uno entre corchetes", () => {
    const muestras = [
      'import { applyWalletEnTx } from "./ledger";',
      "const m = await import('./ledger'); m.applyPointsEnTx(tx, x);",
      'const f = ledger["applyBoostCreditsEnTx"];',
    ];
    for (const codigo of muestras) {
      expect(apariciones("muestra.ts", codigo), codigo).toHaveLength(1);
    }
  });
});
