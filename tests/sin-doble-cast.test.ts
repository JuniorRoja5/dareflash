/**
 * CENSO DEL `as unknown as` EN LOS TESTS (PDT · e).
 *
 * Un `x as unknown as T` le dice a TypeScript «no compruebes nada»: compila aunque `x` no se parezca a
 * `T`. En un test eso esconde justo lo que el test debería ver. Pasó: `registro-edad` tipaba la
 * respuesta de la API como `Record<string, never>` y la leía con un doble cast; un `<video>` falso de
 * la subida era un objeto suelto con forma de vídeo; los globales de jsdom (`fetch`, `matchMedia`,
 * `IntersectionObserver`) se pisaban a mano en vez de con `vi.stubGlobal`.
 *
 * LA REGLA: fuera de las FORMAS de abajo, un `as unknown as` nuevo en `tests/` es rojo, con fichero y
 * línea. Antes de añadir uno a la lista, prueba con un `as` simple (TypeScript sí compara los dos
 * tipos) o con el tipo de verdad; casi todos los que había no hacían falta.
 *
 * Por AST (no por texto): un comentario que NOMBRA la construcción no cuenta.
 *
 * Para romperlo: añadir un `as unknown as` en cualquier test (rojo, con su sitio); quitar una entrada de
 * `PERMITIDOS` (rojo en su fichero).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const TESTS = path.join(RAIZ, "tests");

/**
 * LA ÚNICA FORMA LIBRE: `null as unknown as T` DENTRO de un `vi.hoisted(...)`. Es el marcador de un
 * valor que el test rellena antes de usarlo (el cliente de Prisma en `beforeAll`, un `vi.fn` en el
 * mock): `vi.hoisted` corre antes que los imports y no hay nada con lo que construirlo aún. Fuera de
 * `vi.hoisted`, un `null` con tipo de objeto no tiene esa excusa.
 */
function esMarcadorDeHoisted(nodo: ts.AsExpression): boolean {
  const dentro = sinParentesis((nodo.expression as ts.AsExpression).expression);
  if (dentro.kind !== ts.SyntaxKind.NullKeyword) return false;
  for (let p: ts.Node | undefined = nodo.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && p.expression.getText() === "vi.hoisted") return true;
  }
  return false;
}

/**
 * LOS DEMÁS, sitio a sitio: fichero → tipo de destino (tal como se escribe) → cuántos y por qué. Un
 * sitio nuevo con el mismo tipo en el mismo fichero también es rojo: la cuenta es exacta.
 */
const DOBLE_PARCIAL =
  "doble PARCIAL de una interfaz ancha (cliente de Prisma, Redis): solo lleva los métodos del camino " +
  "que se prueba (un fallo, un choque), y la interfaz entera tiene cientos";
const POR_CLAVE =
  "diccionario o módulo recorrido por una clave que se calcula (un `string`): su tipo tiene claves " +
  "fijas y no admite índice, y el test lo recorre entero a propósito";

const PERMITIDOS: Record<string, Record<string, { n: number; porque: string }>> = {
  "tests/aforo.test.ts": { RedisAforo: { n: 1, porque: DOBLE_PARCIAL } },
  "tests/geo-ip.test.ts": { PrismaClient: { n: 1, porque: DOBLE_PARCIAL } },
  "tests/registration.test.ts": { PrismaClient: { n: 3, porque: DOBLE_PARCIAL } },
  "tests/notificaciones.test.ts": {
    Aviso: {
      n: 1,
      porque:
        "un aviso MAL FORMADO a propósito: lo que se prueba es que la validación en tiempo de " +
        "ejecución lo rechaza, y con su tipo correcto no se podría escribir",
    },
  },
  "tests/resumen-admin.test.ts": {
    EmailMessage: {
      n: 1,
      porque:
        "el `payload` de un Job es `Json` para Prisma; su forma la fija quien lo encola " +
        "(`enqueueEmail`) y el test la comprueba campo a campo justo debajo",
    },
  },
  "tests/textos-traducciones.test.ts": {
    "typeof es.registro": {
      n: 1,
      porque: "el inglés con la forma del CASTELLANO, como lo tipa la app (`Textos`)",
    },
    "typeof es.api": {
      n: 1,
      porque: "el inglés con la forma del CASTELLANO, como lo tipa la app (`Textos`)",
    },
  },
  "tests/mensajes-api-congelados.test.ts": {
    "Record<string, Record<string, unknown> | undefined>": { n: 1, porque: POR_CLAVE },
  },
  "tests/textos-base.test.ts": {
    "Record<string, Espacio>": { n: 1, porque: POR_CLAVE },
    "Record<string, Record<string, Texto>>": { n: 1, porque: POR_CLAVE },
  },
  "tests/titular-display.test.ts": {
    "Record<string, Record<string, unknown>>": { n: 1, porque: POR_CLAVE },
  },
  "tests/zod-fuera-del-cliente.test.ts": {
    "Record<string, readonly string[]>": { n: 1, porque: POR_CLAVE },
  },
};

function sinParentesis(e: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(e) ? sinParentesis(e.expression) : e;
}

export interface DobleCast {
  linea: number;
  tipo: string;
  marcador: boolean;
}

/** Los `x as unknown as T` de un fuente, con su línea y su tipo de destino. */
export function doblesCasts(fuente: string, nombre = "x.tsx"): DobleCast[] {
  const sf = ts.createSourceFile(nombre, fuente, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fuera: DobleCast[] = [];
  const visitar = (n: ts.Node): void => {
    if (ts.isAsExpression(n)) {
      const dentro = sinParentesis(n.expression);
      if (ts.isAsExpression(dentro) && dentro.type.kind === ts.SyntaxKind.UnknownKeyword) {
        fuera.push({
          linea: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          tipo: n.type.getText(sf).replace(/\s+/g, " "),
          marcador: esMarcadorDeHoisted(n),
        });
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return fuera;
}

function ficherosDeTests(d = TESTS): string[] {
  const fuera: string[] = [];
  for (const n of readdirSync(d)) {
    const p = path.join(d, n);
    if (statSync(p).isDirectory()) {
      if (n !== "__snapshots__" && n !== "fixtures") fuera.push(...ficherosDeTests(p));
    } else if (/\.tsx?$/.test(n)) fuera.push(p);
  }
  return fuera;
}

const relativo = (p: string) => path.relative(RAIZ, p).split(path.sep).join("/");

/** Lo que sobra respecto a `PERMITIDOS`, como `fichero:línea  as unknown as Tipo`. */
function sobrantes(): string[] {
  const fuera: string[] = [];
  for (const f of ficherosDeTests()) {
    const rel = relativo(f);
    const porTipo = new Map<string, number[]>();
    for (const c of doblesCasts(readFileSync(f, "utf8"), f)) {
      if (c.marcador) continue;
      porTipo.set(c.tipo, [...(porTipo.get(c.tipo) ?? []), c.linea]);
    }
    for (const [tipo, lineas] of porTipo) {
      const permitidos = PERMITIDOS[rel]?.[tipo]?.n ?? 0;
      if (lineas.length > permitidos) {
        for (const l of lineas) fuera.push(`${rel}:${l}  as unknown as ${tipo}`);
      }
    }
  }
  return fuera;
}

describe("`as unknown as` en tests/", () => {
  it("ninguno fuera de las formas permitidas (fichero:línea)", () => {
    expect(sobrantes()).toEqual([]);
  });

  it("y la lista no guarda sitios que ya no existen (cada entrada se usa EXACTAMENTE)", () => {
    const sobranEnLista: string[] = [];
    for (const [rel, tipos] of Object.entries(PERMITIDOS)) {
      const casts = doblesCasts(readFileSync(path.join(RAIZ, rel), "utf8"), rel).filter(
        (c) => !c.marcador,
      );
      for (const [tipo, { n }] of Object.entries(tipos)) {
        const hay = casts.filter((c) => c.tipo === tipo).length;
        if (hay !== n) sobranEnLista.push(`${rel} ${tipo}: lista ${n}, hay ${hay}`);
      }
    }
    expect(sobranEnLista).toEqual([]);
  });

  it("cada entrada de la lista dice por qué", () => {
    for (const tipos of Object.values(PERMITIDOS)) {
      for (const { porque } of Object.values(tipos)) expect(porque.length).toBeGreaterThan(40);
    }
  });
});

describe("DIENTES del detector (fuentes sintéticas)", () => {
  it("ve un `as unknown as` nuevo, con su línea y su tipo", () => {
    const f = ["const a = 1;", "const b = a as unknown as string;"].join("\n");
    expect(doblesCasts(f)).toEqual([{ linea: 2, tipo: "string", marcador: false }]);
  });

  it("también entre paréntesis y en una expresión de varias líneas", () => {
    const f = "const b = (\n  ({ x: 1 }) as unknown\n) as Window;";
    expect(doblesCasts(f).map((c) => c.tipo)).toEqual(["Window"]);
  });

  it("el `null` de `vi.hoisted` es marcador; el mismo `null` fuera de `vi.hoisted`, no", () => {
    const dentro = "const H = vi.hoisted(() => ({ p: null as unknown as PrismaClient }));";
    const fuera = "const p = null as unknown as PrismaClient;";
    expect(doblesCasts(dentro)[0]?.marcador).toBe(true);
    expect(doblesCasts(fuera)[0]?.marcador).toBe(false);
  });

  it("un comentario que NOMBRA la construcción no cuenta", () => {
    expect(doblesCasts("// x as unknown as T\n/* y as unknown as U */")).toEqual([]);
  });
});
