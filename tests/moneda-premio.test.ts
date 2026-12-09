/**
 * LA MONEDA DEL PREMIO ES OBLIGATORIA, Y HOY SOLO USD (PMO).
 *
 * Antes, `Marcador`, `ImportePremio`, `formatearImporte`, `partesDeImporte` e `importeConMoneda` tenían
 * `"USD"` por defecto, y la portada escribía el «$» a mano. Un premio en otra moneda habría salido con
 * «$» sin que fallara nada. Aquí se fija:
 *
 *  1. Sin moneda NO COMPILA (los `@ts-expect-error` de abajo: si alguien vuelve a poner un defecto, el
 *     `tsc` de los tests se queja de que ya no hay error que esperar).
 *  2. CENSO, por AST (sin comentarios): ningún parámetro de `src/` tiene una moneda ISO como valor por
 *     defecto, y en `src/components`, `src/app` y la portada ningún texto escribe «$» junto a una cifra.
 *  3. Solo monedas de `MONEDAS_PREMIO`: el esquema de creación (admin y propuesta de empresa) rechaza
 *     EUR, el CHECK de la BD también, y la migración repite EXACTAMENTE la lista de la constante.
 *
 * Para romperlo: devolver el `= "USD"` a un parámetro (rojo 1 en `tsc` y rojo 2), escribir
 * `` `$${n}` `` en un componente (rojo 2), añadir "EUR" a `MONEDAS_PREMIO` sin migración (rojo 3), o
 * quitar el CHECK de la migración (rojo 3).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { Marcador } from "../src/components/ui/marcador";
import { ImportePremio } from "../src/components/ui/importe-premio";
import { DEFAULT_CURRENCY, MONEDAS_PREMIO } from "../src/config/constants";
import type { PrismaClient } from "../src/generated/prisma/client";
import { importeConMoneda } from "../src/lib/dinero";
import { formatearImporte, formatearImporteCorto, partesDeImporte } from "../src/lib/formato";
import { premioCorto } from "../src/lib/portada";
import { crearRetoSchema } from "../src/server/services/retos-admin";
import { solicitudRetoSchema } from "../src/server/services/retos-empresa";
import { es } from "../src/textos/es";

import { crearUsuario, createTestPrisma, resetDb } from "./helpers/db";

const RAIZ = process.cwd();
const DIA = 86_400_000;

// ---------------------------------------------------------------------------------------------------
// 1 · Sin moneda no compila. Estas funciones NUNCA se llaman (sin moneda, `Intl` lanzaría): existen
// para que `tsc -p tsconfig.test.json` compruebe que cada llamada sin moneda ES un error.
// ---------------------------------------------------------------------------------------------------
export function sinMonedaNoCompila(): unknown[] {
  return [
    // @ts-expect-error la moneda es obligatoria
    formatearImporte(100, "es"),
    // @ts-expect-error la moneda es obligatoria
    partesDeImporte(100, "es"),
    // @ts-expect-error la moneda es obligatoria
    importeConMoneda(100, "es"),
    // @ts-expect-error la moneda es obligatoria
    premioCorto(100),
    // @ts-expect-error la moneda es obligatoria
    formatearImporteCorto(100),
    // @ts-expect-error la moneda es obligatoria
    ImportePremio({ cents: 100, idioma: "es" }),
    // @ts-expect-error la moneda es obligatoria
    Marcador({ cents: 100, idioma: "es", deadlineMs: null, textoAbreEn: "" }),
  ];
}

describe("1 · la moneda se pasa siempre", () => {
  it("y con ella, el símbolo es el de esa moneda", () => {
    expect(formatearImporte(125_000, "es", "USD")).toBe("$1,250.00");
    expect(formatearImporte(125_000, "es", "EUR")).toBe("€1,250.00");
    expect(importeConMoneda(5000, "es", "EUR")).toBe("€50.00");
    expect(premioCorto(840_000, "EUR")).toBe("€8.4k");
    expect(premioCorto(25_000, "USD")).toBe("$250");
  });
});

// ---------------------------------------------------------------------------------------------------
// 2 · Censo
// ---------------------------------------------------------------------------------------------------
function ficheros(dir: string): string[] {
  const fuera: string[] = [];
  for (const nombre of readdirSync(dir)) {
    const p = path.join(dir, nombre);
    if (statSync(p).isDirectory()) {
      if (nombre === "generated") continue;
      fuera.push(...ficheros(p));
    } else if (/\.(ts|tsx)$/.test(nombre)) {
      fuera.push(p);
    }
  }
  return fuera;
}

const rel = (p: string) => path.relative(RAIZ, p).replaceAll("\\", "/");

function arbol(p: string): ts.SourceFile {
  return ts.createSourceFile(
    p,
    readFileSync(p, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    p.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function recorrer(n: ts.Node, f: (n: ts.Node) => void): void {
  f(n);
  n.forEachChild((h) => recorrer(h, f));
}

/** Los códigos ISO 4217 que conoce el ICU: «una moneda» es uno de estos, no tres mayúsculas cualquiera. */
const MONEDAS_ISO = new Set(Intl.supportedValuesOf("currency"));

/** Un valor por defecto que es una moneda: en un parámetro (`moneda = "USD"`) o en props desestructuradas. */
function defectosDeMoneda(sf: ts.SourceFile): string[] {
  const hallados: string[] = [];
  recorrer(sf, (n) => {
    if (
      (ts.isParameter(n) || ts.isBindingElement(n)) &&
      n.initializer &&
      (ts.isStringLiteral(n.initializer) || ts.isNoSubstitutionTemplateLiteral(n.initializer)) &&
      MONEDAS_ISO.has(n.initializer.text)
    ) {
      const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
      hallados.push(`${rel(sf.fileName)}:${line + 1} ${n.getText()}`);
    }
  });
  return hallados;
}

/**
 * Un SÍMBOLO DE MONEDA ESCRITO A MANO junto a una cifra: «$250» en un texto, `` `$${n}` `` (el trozo de
 * plantilla acaba en el símbolo y sigue una expresión), o un `<span>$</span>` suelto. Solo mira
 * literales y texto JSX: un comentario no cuenta (no es lo que se pinta).
 */
const SIMBOLO = "[$€£]";
const CIFRA_TRAS_SIMBOLO = new RegExp(`${SIMBOLO}\\s?\\d`);
const SIMBOLO_SUELTO = new RegExp(`^\\s*${SIMBOLO}\\s*$`);
const SIMBOLO_ANTES_DE_EXPRESION = new RegExp(`${SIMBOLO}$`);

function simbolosEscritos(sf: ts.SourceFile): { donde: string; texto: string }[] {
  const hallados: { donde: string; texto: string }[] = [];
  const apuntar = (n: ts.Node, texto: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
    hallados.push({ donde: `${rel(sf.fileName)}:${line + 1}`, texto });
  };
  recorrer(sf, (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) {
      const t = n.text;
      if (CIFRA_TRAS_SIMBOLO.test(t) || SIMBOLO_SUELTO.test(t)) apuntar(n, t);
    } else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n)) {
      if (SIMBOLO_ANTES_DE_EXPRESION.test(n.text) || CIFRA_TRAS_SIMBOLO.test(n.text)) {
        apuntar(n, n.text);
      }
    } else if (ts.isTemplateTail(n) && CIFRA_TRAS_SIMBOLO.test(n.text)) {
      apuntar(n, n.text);
    }
  });
  return hallados;
}

/**
 * LAS EXCEPCIONES, CERRADAS: fichero, texto, CUÁNTAS VECES y por qué. Contar las veces importa: si no,
 * un «$» suelto nuevo en el mismo fichero pasaría escondido detrás de uno declarado. Una nueva se añade
 * aquí con su razón, o el test la nombra en rojo.
 */
const EXCEPCIONES_SIMBOLO: { fichero: string; texto: string; veces: number; porque: string }[] = [
  {
    fichero: "src/app/style-guide/page.tsx",
    texto: "$",
    veces: 2,
    porque:
      "la guía de estilo (página de desarrollo) DIBUJA a mano el marcador y la ley de jerarquía " +
      "del brief, trozo a trozo, para enseñar la composición; no es un importe que la app formatee",
  },
  {
    fichero: "src/app/style-guide/page.tsx",
    texto: "$3.00",
    veces: 1,
    porque: "el valor MAL TECLEADO del ejemplo de error de un campo (el campo pide solo la cifra)",
  },
  {
    fichero: "src/app/style-guide/page.tsx",
    texto: "El premio mínimo es $5.00. Sube la cifra para poder publicar el reto.",
    veces: 1,
    porque: "el mensaje de error de ese mismo ejemplo, escrito como lo enseña la guía",
  },
];

const claveExcepcion = (fichero: string, texto: string) => `${fichero}|${texto}`;

describe("2 · censo: ni moneda por defecto ni símbolo escrito a mano", () => {
  it("ningún parámetro de src/ tiene una moneda como valor por defecto", () => {
    const hallados = ficheros(path.join(RAIZ, "src")).flatMap((p) => defectosDeMoneda(arbol(p)));
    expect(hallados).toEqual([]);
  });

  it("en src/components, src/app y la portada no se escribe «$» junto a una cifra", () => {
    const zona = [
      ...ficheros(path.join(RAIZ, "src/components")),
      ...ficheros(path.join(RAIZ, "src/app")),
      path.join(RAIZ, "src/server/services/portada.ts"),
      path.join(RAIZ, "src/lib/portada.ts"),
    ];
    const hallados = zona.flatMap((p) => simbolosEscritos(arbol(p)));
    // Lo declarado sale de la cuenta, tantas veces como se declaró (ni una más).
    const quedan = new Map(
      EXCEPCIONES_SIMBOLO.map((e) => [claveExcepcion(e.fichero, e.texto), e.veces]),
    );
    const sinDeclarar = hallados.filter((h) => {
      const k = claveExcepcion(h.donde.replace(/:\d+$/, ""), h.texto);
      const n = quedan.get(k) ?? 0;
      if (n <= 0) return true;
      quedan.set(k, n - 1);
      return false;
    });
    expect(sinDeclarar.map((h) => `${h.donde} «${h.texto}»`)).toEqual([]);
  });

  it("las excepciones siguen existiendo, las veces declaradas (si no, se corrige la lista)", () => {
    for (const e of EXCEPCIONES_SIMBOLO) {
      const veces = simbolosEscritos(arbol(path.join(RAIZ, e.fichero))).filter(
        (h) => h.texto === e.texto,
      ).length;
      expect(veces, `${e.fichero} «${e.texto}»`).toBe(e.veces);
    }
  });

  it("y el censo muerde: lo encuentra en un fichero de muestra", () => {
    const muestra = ts.createSourceFile(
      "muestra.tsx",
      [
        "// $5 en un comentario no cuenta",
        'export function F({ moneda = "EUR" }: { moneda?: string }, n = 1, c = "USD") {',
        "  const a = `$${n}k`;",
        '  const b = "$250";',
        "  return <p>$</p>;",
        "}",
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    expect(defectosDeMoneda(muestra)).toHaveLength(2);
    expect(simbolosEscritos(muestra).map((h) => h.texto)).toEqual(["$", "$250", "$"]);
  });
});

// ---------------------------------------------------------------------------------------------------
// 3 · Solo monedas del catálogo
// ---------------------------------------------------------------------------------------------------
describe("3 · solo las monedas de MONEDAS_PREMIO", () => {
  const AHORA = new Date("2026-12-09T12:00:00Z");
  const base = {
    title: "Reto de la moneda",
    category: "fitness",
    prizeAmountCents: "5000",
    startsAt: new Date(AHORA.getTime() + DIA).toISOString(),
    deadline: new Date(AHORA.getTime() + 7 * DIA).toISOString(),
    winnersCount: "1",
  };

  it("hoy el catálogo es USD, y la moneda por defecto está en él", () => {
    expect([...MONEDAS_PREMIO]).toEqual(["USD"]);
    expect(MONEDAS_PREMIO).toContain(DEFAULT_CURRENCY);
  });

  it("crear un reto (admin) con EUR: rechazado, con su frase", () => {
    const r = crearRetoSchema(AHORA).safeParse({ ...base, prizeCurrency: "EUR" });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain(es.api.retoMoneda);
  });

  it("proponer un reto (empresa) con EUR: rechazado, con la clave del mensaje", () => {
    const r = solicitudRetoSchema(AHORA).safeParse({ ...base, prizeCurrency: "EUR" });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain("retoMoneda");
  });

  it("sin moneda, la de siempre; con USD, aceptado", () => {
    const sin = crearRetoSchema(AHORA).safeParse(base);
    expect(sin.success && sin.data.prizeCurrency).toBe("USD");
    expect(crearRetoSchema(AHORA).safeParse({ ...base, prizeCurrency: "USD" }).success).toBe(true);
    expect(solicitudRetoSchema(AHORA).safeParse(base).success).toBe(true);
  });

  it("la migración repite EXACTAMENTE la lista de la constante", () => {
    const sql = readFileSync(
      path.join(RAIZ, "prisma/migrations/20261209120000_moneda_premio/migration.sql"),
      "utf8",
    );
    // ANCLADO al principio de la línea (`^`, con `m`): sin el ancla, la sentencia comentada
    // (`-- ALTER TABLE …`) también casaba y el test seguía verde con el CHECK quitado.
    const m = sql.match(
      /^ALTER TABLE `Challenge` ADD CONSTRAINT `Challenge_prizeCurrency_catalogo` CHECK \(`prizeCurrency` COLLATE utf8mb4_bin IN \(([^)]*)\)\);$/m,
    );
    expect(m, "no está el CHECK de la moneda").not.toBeNull();
    const enLaMigracion = m![1]!.split(",").map((s) => s.trim().replace(/^'|'$/g, ""));
    expect(enLaMigracion).toEqual([...MONEDAS_PREMIO]);
  });

  describe("y la BD también", () => {
    let prisma: PrismaClient;
    let creador: string;
    beforeAll(() => {
      prisma = createTestPrisma();
    });
    afterAll(async () => {
      await prisma.$disconnect();
    });
    beforeEach(async () => {
      await resetDb(prisma);
      creador = await crearUsuario(prisma, { username: "admin_moneda" });
    });

    const reto = (codigo: string, prizeCurrency: string) =>
      prisma.challenge.create({
        data: {
          title: "Reto",
          slug: "reto",
          publicCode: codigo,
          category: "fitness",
          status: "DRAFT",
          prizeAmountCents: 5000,
          prizeCurrency,
          startsAt: new Date(Date.now() + DIA),
          deadline: new Date(Date.now() + 7 * DIA),
          winnersCount: 1,
          createdById: creador,
        },
        select: { id: true },
      });

    it("un INSERT con EUR lo para el CHECK", async () => {
      await expect(reto("mon00001", "EUR")).rejects.toThrow(
        /Challenge_prizeCurrency_catalogo|CONSTRAINT/,
      );
      expect(await prisma.challenge.count()).toBe(0);
    });

    it("y un UPDATE a mano, también", async () => {
      const { id } = await reto("mon00002", "USD");
      await expect(
        prisma.$executeRawUnsafe(
          "UPDATE `Challenge` SET `prizeCurrency` = 'EUR' WHERE `id` = ?",
          id,
        ),
      ).rejects.toThrow(/Challenge_prizeCurrency_catalogo|CONSTRAINT/);
      const fila = await prisma.challenge.findUniqueOrThrow({ where: { id } });
      expect(fila.prizeCurrency).toBe("USD");
    });

    it("y en minúsculas tampoco: la columna no distingue mayúsculas, el CHECK sí", async () => {
      // `utf8mb4_unicode_ci` da 'usd' = 'USD'; el cierre compara exacto y no pagaría ese premio.
      await expect(reto("mon00003", "usd")).rejects.toThrow(
        /Challenge_prizeCurrency_catalogo|CONSTRAINT/,
      );
      expect(await prisma.challenge.count()).toBe(0);
    });
  });
});
