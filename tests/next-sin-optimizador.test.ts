/**
 * NEXT SIN OPTIMIZADOR DE IMÁGENES, SIN `next/og` Y SIN `"use cache"` (PNX, 2026-12-10).
 *
 * ┌─ POR QUÉ ────────────────────────────────────────────────────────────────────────────────────┐
 * │ Los fallos graves de Next autoalojado de 2026 entraron casi todos por tres puertas que este   │
 * │ producto NO usa: el optimizador de `/_next/image` (SSRF, un SVG del atacante procesado con    │
 * │ `dangerouslyAllowSVG` en false, RCE), `next/og` con `ImageResponse` (RCE) y las funciones con │
 * │ `"use cache"` (fugas entre usuarios y envenenamiento de caché). Avatares y portadas los sirve │
 * │ Caddy con un `<img>` normal; nada se cachea con `"use cache"`.                                │
 * │ Que no se usen no basta: hay que impedir que vuelvan sin que nadie lo decida.                 │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Dos capas:
 *  1. `images.unoptimized: true` en next.config, con el cargador por defecto. Con eso el servidor de
 *     Next responde 404 en `/_next/image` ANTES de validar la URL o leer una imagen. Y se comprueba
 *     en el código de Next instalado que esa puerta sigue ahí: si una versión futura deja de mirar
 *     `unoptimized`, la config ya no apagaría nada y esto se pone rojo al actualizar.
 *  2. Censo por AST de `src/`: ningún import (estático, dinámico o `require`) de `next/image`,
 *     `next/legacy/image` ni `next/og`; ningún identificador `ImageResponse`; ninguna directiva
 *     `"use cache"` (ni sus variantes `"use cache: …"`). Un comentario que los nombra no cuenta.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

const RAIZ = process.cwd();
const MODULOS_VETADOS = new Set(["next/image", "next/legacy/image", "next/og"]);

type Hallazgo = { linea: number; que: string };

/** Los hallazgos de UN fichero. Gramática por extensión: en un `.tsx`, `<T>x` es JSX. */
export function prohibidos(fuente: string, nombre = "x.ts"): Hallazgo[] {
  const kind = nombre.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(nombre, fuente, ts.ScriptTarget.Latest, true, kind);
  const fuera: Hallazgo[] = [];
  const linea = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const modulo = (n: ts.Node, texto: string) => {
    if (MODULOS_VETADOS.has(texto)) fuera.push({ linea: linea(n), que: `import de ${texto}` });
  };
  const directivas = (cuerpo: readonly ts.Statement[]) => {
    for (const s of cuerpo) {
      if (!ts.isExpressionStatement(s) || !ts.isStringLiteral(s.expression)) break;
      if (/^use cache\b/.test(s.expression.text)) {
        fuera.push({ linea: linea(s), que: `directiva "${s.expression.text}"` });
      }
    }
  };

  directivas(sf.statements);
  const visitar = (n: ts.Node): void => {
    if (
      (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) &&
      n.moduleSpecifier &&
      ts.isStringLiteral(n.moduleSpecifier)
    ) {
      modulo(n, n.moduleSpecifier.text);
    }
    if (ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
      const esImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
      const esRequire = ts.isIdentifier(n.expression) && n.expression.text === "require";
      if (esImport || esRequire) modulo(n, n.arguments[0].text);
    }
    if (ts.isIdentifier(n) && n.text === "ImageResponse") {
      fuera.push({ linea: linea(n), que: "ImageResponse" });
    }
    if (
      (ts.isFunctionDeclaration(n) ||
        ts.isFunctionExpression(n) ||
        ts.isArrowFunction(n) ||
        ts.isMethodDeclaration(n)) &&
      n.body &&
      ts.isBlock(n.body)
    ) {
      directivas(n.body.statements);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return fuera;
}

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) return e === "generated" ? [] : ficheros(p);
    return /\.(tsx?|mts|cts|jsx?|mjs)$/.test(e) ? [p] : [];
  });
}

describe("el optimizador de /_next/image está apagado", () => {
  it("next.config: `unoptimized` y el cargador por defecto", () => {
    expect(nextConfig.images?.unoptimized, "el optimizador volvió a estar encendido").toBe(true);
    // Un cargador propio no pasa por el optimizador, pero lo convertiría en OTRA cosa que vigilar.
    expect(nextConfig.images?.loader ?? "default").toBe("default");
    expect(nextConfig.images?.loaderFile).toBeUndefined();
  });

  it("y el Next instalado sigue respondiendo 404 por esa opción, antes de validar nada", () => {
    const servidor = readFileSync(
      path.join(RAIZ, "node_modules/next/dist/server/next-server.js"),
      "utf8",
    );
    const puerta = servidor.indexOf(
      "if (imagesConfig.loader !== 'default' || imagesConfig.unoptimized) {",
    );
    expect(
      puerta,
      "Next ya no mira `images.unoptimized` en /_next/image: revisar la PNX",
    ).toBeGreaterThan(-1);
    const tras = servidor.slice(puerta, puerta + 200);
    expect(tras).toContain("render404");
    // Y la puerta va ANTES de validar parámetros (o sea, antes de pedir la imagen a nadie).
    expect(puerta).toBeLessThan(servidor.indexOf("ImageOptimizerCache.validateParams(", puerta));
  });
});

describe('censo de src/: ni next/image, ni next/og, ni ImageResponse, ni "use cache"', () => {
  it("ningún fichero de src/ los usa", () => {
    const hallados = ficheros(path.join(RAIZ, "src")).flatMap((f) => {
      const rel = path.relative(RAIZ, f).replaceAll("\\", "/");
      return prohibidos(readFileSync(f, "utf8"), rel).map((h) => `${rel}:${h.linea} ${h.que}`);
    });
    expect(hallados, "vuelve una puerta cerrada en la PNX").toEqual([]);
  });

  describe("dientes sintéticos", () => {
    const casos: [string, string, string, number][] = [
      ["import estático", `import Image from "next/image";`, "x.tsx", 1],
      ["import de tipos también", `import type { ImageProps } from "next/image";`, "x.ts", 1],
      ["legacy", `import Image from "next/legacy/image";`, "x.tsx", 1],
      ["re-export", `export { default } from "next/image";`, "x.ts", 1],
      ["import dinámico", `const m = await import("next/og");`, "x.ts", 1],
      ["require", `const og = require("next/og");`, "x.ts", 1],
      ["ImageResponse", `import { ImageResponse } from "next/og";`, "x.ts", 2],
      ["directiva de fichero", `"use cache";\nexport const a = 1;`, "x.ts", 1],
      ["variante con perfil", `'use cache: private';\nexport const a = 1;`, "x.ts", 1],
      [
        "directiva en función",
        `export async function f() {\n  "use strict";\n  "use cache";\n  return 1;\n}`,
        "x.ts",
        1,
      ],
      ["en un comentario no", `// import Image from "next/image"; "use cache"`, "x.tsx", 0],
      ["en JSX de un comentario no", `const a = <p>{/* no next/image */}</p>;`, "x.tsx", 0],
      ["una cadena que no es directiva no", `const s = f("use cache");`, "x.ts", 0],
      ["`use client` no", `"use client";\nexport const a = 1;`, "x.tsx", 0],
      ["next/link no", `import Link from "next/link";`, "x.tsx", 0],
    ];
    for (const [nombre, fuente, fichero, n] of casos) {
      it(nombre, () => {
        expect(prohibidos(fuente, fichero)).toHaveLength(n);
      });
    }
  });
});
