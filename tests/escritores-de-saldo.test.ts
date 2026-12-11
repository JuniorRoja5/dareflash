/**
 * QUIÉN ESCRIBE UN SALDO (PRC · corrección).
 *
 * `User.pointsBalance`, `walletBalanceCents`, `boostBalance` y `Empresa.creditosSaldo` son cachés de su
 * ledger. Los escriben SOLO:
 *  - `ledger.ts` (puntos, monedero, Boost) y `creditos.ts` (créditos): con su fila, en la misma
 *    transacción;
 *  - `regularizacion-saldo.ts`: el recálculo del caché desde el ledger, el único sin fila.
 *
 * Se recorre `src/` por AST y se busca una escritura de cualquiera de las cuatro columnas:
 *  - por Prisma: la columna dentro de un `data`, `create` o `update` (incluido `{ increment }`);
 *  - por SQL: la columna seguida de `=` en un texto (`SET … pointsBalance = …`), o un `SET` seguido de
 *    una columna interpolada (`SET ${col} =`, como hace el primitivo).
 * Una escritura fuera de los tres ficheros es rojo con su fichero y su línea.
 *
 * Para romperlo: escribir `walletBalanceCents` en un `data` de cualquier otro servicio (rojo).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(__dirname, "..");
const COLUMNAS = ["pointsBalance", "walletBalanceCents", "boostBalance", "creditosSaldo"];
const AUTORIZADOS = [
  "src/server/services/ledger.ts",
  "src/server/services/creditos.ts",
  "src/server/services/regularizacion-saldo.ts",
];
const ESCRITURA_PRISMA = new Set(["data", "create", "update"]);
const SQL_COLUMNA = new RegExp(`\\b(${COLUMNAS.join("|")})\`?\\s*=(?!=)`);

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

/** Las escrituras de saldo de un fichero, como «línea N: qué». */
export function escriturasDeSaldo(codigo: string, nombre = "m.tsx"): string[] {
  const sf = ts.createSourceFile(nombre, codigo, ts.ScriptTarget.Latest, true);
  const fuera: string[] = [];
  const linea = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;

  const dentroDeEscritura = (n: ts.Node): boolean => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isCallExpression(p)) return false;
      if (ts.isPropertyAssignment(p) && ESCRITURA_PRISMA.has(p.name.getText(sf))) return true;
    }
    return false;
  };

  const visitar = (n: ts.Node): void => {
    if (
      (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) &&
      COLUMNAS.includes(n.name.getText(sf).replace(/["'`]/g, "")) &&
      dentroDeEscritura(n)
    ) {
      fuera.push(`línea ${linea(n)}: ${n.name.getText(sf)} en una escritura de Prisma`);
    }
    if (
      ts.isStringLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n)
    ) {
      if (SQL_COLUMNA.test(n.text)) fuera.push(`línea ${linea(n)}: SQL que asigna un saldo`);
      if (/\bSET\s*$/i.test(n.text) && (ts.isTemplateHead(n) || ts.isTemplateMiddle(n))) {
        fuera.push(`línea ${linea(n)}: SQL que asigna una columna interpolada`);
      }
    }
    n.forEachChild(visitar);
  };
  visitar(sf);
  return fuera;
}

describe("solo tres ficheros escriben un saldo", () => {
  it("ninguna escritura de saldo fuera de ledger.ts, creditos.ts y regularizacion-saldo.ts", () => {
    const vistas: Record<string, string[]> = {};
    for (const f of ficheros(path.join(RAIZ, "src"))) {
      const rel = path.relative(RAIZ, f).replaceAll(path.sep, "/");
      const e = escriturasDeSaldo(readFileSync(f, "utf8"), f);
      if (e.length > 0) vistas[rel] = e;
    }
    const fueraDeLaLista = Object.fromEntries(
      Object.entries(vistas).filter(([f]) => !AUTORIZADOS.includes(f)),
    );
    expect(fueraDeLaLista).toEqual({});
    // Control: los tres autorizados escriben de verdad (si el detector no los viera, estaría ciego).
    expect(Object.keys(vistas).sort()).toEqual([...AUTORIZADOS].sort());
  });

  it("el detector no está ciego", () => {
    expect(
      escriturasDeSaldo(
        "await db.user.update({ where: { id }, data: { walletBalanceCents: 5 } });",
      ),
    ).toHaveLength(1);
    expect(
      escriturasDeSaldo(
        "await tx.user.update({ where: { id }, data: { pointsBalance: { increment: 1 } } });",
      ),
    ).toHaveLength(1);
    expect(
      escriturasDeSaldo("await db.user.create({ data: { username, boostBalance } });"),
    ).toHaveLength(1);
    expect(
      escriturasDeSaldo("await tx.$executeRaw`UPDATE `Empresa` SET creditosSaldo = 1`;"),
    ).not.toHaveLength(0);
    expect(escriturasDeSaldo("await tx.$executeRaw`UPDATE x SET ${col} = ${v}`;")).toHaveLength(1);
    // Lo que NO es escribir: leer, ordenar, filtrar.
    expect(
      escriturasDeSaldo(
        "await db.user.findMany({ select: { pointsBalance: true }, where: { boostBalance: { gt: 0 } }, orderBy: { pointsBalance: 'desc' } });",
      ),
    ).toEqual([]);
    expect(
      escriturasDeSaldo("await tx.$queryRaw`SELECT c.pointsBalance <> 1, c.boostBalance >= 2`;"),
    ).toEqual([]);
  });
});
