/**
 * CENSO DE LAS ASERCIONES «SIN COMPROBAR» EN LOS TESTS (PDT · e).
 *
 * Tres formas le dicen a TypeScript «no compruebes nada», y compilan aunque el valor no se parezca al
 * tipo:
 *   - `x as unknown as T` (y con ángulos: `<T><unknown>x`);
 *   - `x as never` (y `<never>x`): `never` se asigna a todo, así que es lo mismo en un solo paso;
 *   - `x as any as T`: esa la para ya el lint (`no-explicit-any`), no hace falta contarla aquí.
 * En un test eso esconde justo lo que el test debería ver. Pasó: `registro-edad` tipaba la respuesta
 * de la API como `Record<string, never>` y la leía con un doble cast; un `<video>` falso de la subida
 * era un objeto suelto con forma de vídeo; los globales de jsdom (`fetch`, `matchMedia`,
 * `IntersectionObserver`) se pisaban a mano en vez de con `vi.stubGlobal`; una fila de usuario
 * «contaminada» pasaba con `as never` sin la mitad de sus campos.
 *
 * LA REGLA: fuera de las FORMAS de abajo, una aserción sin comprobar nueva en `tests/` es rojo, con
 * fichero y línea. Antes de añadir una a la lista, prueba con un `as` simple (TypeScript sí compara los
 * dos tipos) o con el tipo de verdad; casi todas las que había no hacían falta.
 *
 * Por AST (no por texto): un comentario que NOMBRA la construcción no cuenta. Y cada fichero se lee
 * con SU gramática: en un `.tsx` `<unknown>` es JSX, en un `.ts` es una aserción.
 *
 * Para romperlo: añadir un `as unknown as` o un `as never` en cualquier test (rojo, con su sitio);
 * quitar una entrada de `PERMITIDOS` (rojo en su fichero).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const TESTS = path.join(RAIZ, "tests");

/** Una aserción: `x as T` o `<T>x`. */
type Asercion = ts.AsExpression | ts.TypeAssertion;
const esAsercion = (n: ts.Node): n is Asercion =>
  ts.isAsExpression(n) || ts.isTypeAssertionExpression(n);

function sinParentesis(e: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(e) ? sinParentesis(e.expression) : e;
}

/** `x as unknown` o `<unknown>x`, entre paréntesis o no. */
function esAUnknown(e: ts.Expression): e is Asercion {
  const d = sinParentesis(e);
  return esAsercion(d) && d.type.kind === ts.SyntaxKind.UnknownKeyword;
}

/**
 * LA ÚNICA FORMA LIBRE: `null as unknown as T` DENTRO de un `vi.hoisted(...)`. Es el marcador de un
 * valor que el test rellena antes de usarlo (el cliente de Prisma en `beforeAll`, un `vi.fn` en el
 * mock): `vi.hoisted` corre antes que los imports y no hay nada con lo que construirlo aún. Fuera de
 * `vi.hoisted`, un `null` con tipo de objeto no tiene esa excusa; y un `as never` no es nunca marcador.
 */
function esMarcadorDeHoisted(nodo: Asercion): boolean {
  if (!esAUnknown(nodo.expression)) return false;
  const dentro = sinParentesis((sinParentesis(nodo.expression) as Asercion).expression);
  if (dentro.kind !== ts.SyntaxKind.NullKeyword) return false;
  for (let p: ts.Node | undefined = nodo.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && p.expression.getText() === "vi.hoisted") return true;
  }
  return false;
}

/**
 * LOS DEMÁS, sitio a sitio: fichero → tipo de destino (tal como se escribe; `never` para los
 * `as never`) → cuántos y por qué. Un sitio nuevo con el mismo tipo en el mismo fichero también es
 * rojo: la cuenta es exacta.
 */
const DOBLE_PARCIAL =
  "doble PARCIAL de una interfaz ancha (cliente de Prisma, Redis): solo lleva los métodos del camino " +
  "que se prueba (un fallo, un choque), y la interfaz entera tiene cientos";
const POR_CLAVE =
  "diccionario o módulo recorrido por una clave que se calcula (un `string`): su tipo tiene claves " +
  "fijas y no admite índice, y el test lo recorre entero a propósito";
const MAL_FORMADO =
  "un dato MAL FORMADO a propósito: lo que se prueba es que la validación en tiempo de ejecución " +
  "lo rechaza, y con su tipo correcto no se podría escribir";

const PERMITIDOS: Record<string, Record<string, { n: number; porque: string }>> = {
  "tests/aforo.test.ts": { RedisAforo: { n: 1, porque: DOBLE_PARCIAL } },
  "tests/geo-ip.test.ts": { PrismaClient: { n: 1, porque: DOBLE_PARCIAL } },
  "tests/registration.test.ts": { PrismaClient: { n: 3, porque: DOBLE_PARCIAL } },
  "tests/notificaciones.test.ts": { Aviso: { n: 1, porque: MAL_FORMADO } },
  // Un método «CRYPTO» con su dirección y un «PAYPAL»: fuera del catálogo, que es lo que se prueba.
  "tests/metodos-pago.test.ts": { never: { n: 2, porque: MAL_FORMADO } },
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

export interface SinComprobar {
  linea: number;
  /** El tipo de destino tal como se escribe; `never` para un `as never`. */
  tipo: string;
  marcador: boolean;
}

/** La gramática de un fichero sale de SU extensión: en `.tsx`, `<unknown>` es JSX. */
const gramatica = (nombre: string) =>
  nombre.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;

/** Las aserciones sin comprobar de un fuente, con su línea y su tipo de destino. */
export function sinComprobar(fuente: string, nombre = "x.ts"): SinComprobar[] {
  const sf = ts.createSourceFile(nombre, fuente, ts.ScriptTarget.Latest, true, gramatica(nombre));
  const fuera: SinComprobar[] = [];
  const visitar = (n: ts.Node): void => {
    if (esAsercion(n)) {
      const aNever = n.type.kind === ts.SyntaxKind.NeverKeyword;
      if (aNever || esAUnknown(n.expression)) {
        fuera.push({
          linea: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
          tipo: n.type.getText(sf).replace(/\s+/g, " "),
          marcador: !aNever && esMarcadorDeHoisted(n),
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
const forma = (tipo: string) => (tipo === "never" ? "as never" : `as unknown as ${tipo}`);

/** Lo que sobra respecto a `PERMITIDOS`, como `fichero:línea  as unknown as Tipo`. */
function sobrantes(): string[] {
  const fuera: string[] = [];
  for (const f of ficherosDeTests()) {
    const rel = relativo(f);
    const porTipo = new Map<string, number[]>();
    for (const c of sinComprobar(readFileSync(f, "utf8"), f)) {
      if (c.marcador) continue;
      porTipo.set(c.tipo, [...(porTipo.get(c.tipo) ?? []), c.linea]);
    }
    for (const [tipo, lineas] of porTipo) {
      const permitidos = PERMITIDOS[rel]?.[tipo]?.n ?? 0;
      if (lineas.length > permitidos) {
        for (const l of lineas) fuera.push(`${rel}:${l}  ${forma(tipo)}`);
      }
    }
  }
  return fuera;
}

describe("aserciones sin comprobar en tests/", () => {
  it("ninguna fuera de las formas permitidas (fichero:línea)", () => {
    expect(sobrantes()).toEqual([]);
  });

  it("y la lista no guarda sitios que ya no existen (cada entrada se usa EXACTAMENTE)", () => {
    const sobranEnLista: string[] = [];
    for (const [rel, tipos] of Object.entries(PERMITIDOS)) {
      const casts = sinComprobar(readFileSync(path.join(RAIZ, rel), "utf8"), rel).filter(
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
    expect(sinComprobar(f)).toEqual([{ linea: 2, tipo: "string", marcador: false }]);
  });

  it("también entre paréntesis y en una expresión de varias líneas", () => {
    const f = "const b = (\n  ({ x: 1 }) as unknown\n) as Window;";
    expect(sinComprobar(f).map((c) => c.tipo)).toEqual(["Window"]);
  });

  it("ve un `as never`: el mismo «no compruebes nada» en un paso", () => {
    const f = 'const x: { a: number } = "hola" as never;';
    expect(sinComprobar(f)).toEqual([{ linea: 1, tipo: "never", marcador: false }]);
    expect(sinComprobar(f, "y.tsx")).toHaveLength(1);
  });

  it("ve las aserciones con ángulos en un `.ts`: `<string>(<unknown>1)` y `<never>x`", () => {
    expect(sinComprobar("const s = <string>(<unknown>1);", "a.ts").map((c) => c.tipo)).toEqual([
      "string",
    ]);
    expect(sinComprobar("const s = <string><unknown>1;", "a.ts").map((c) => c.tipo)).toEqual([
      "string",
    ]);
    expect(sinComprobar("const n = <never>x;", "a.ts").map((c) => c.tipo)).toEqual(["never"]);
    // Y mezcladas: `(<unknown>x) as T`.
    expect(sinComprobar("const t = (<unknown>x) as Date;", "a.ts").map((c) => c.tipo)).toEqual([
      "Date",
    ]);
  });

  it("el `null` de `vi.hoisted` es marcador; el mismo `null` fuera de `vi.hoisted`, no", () => {
    const dentro = "const H = vi.hoisted(() => ({ p: null as unknown as PrismaClient }));";
    const fuera = "const p = null as unknown as PrismaClient;";
    expect(sinComprobar(dentro)[0]?.marcador).toBe(true);
    expect(sinComprobar(fuera)[0]?.marcador).toBe(false);
    // Un `as never` dentro de `vi.hoisted` NO es marcador.
    expect(sinComprobar("const H = vi.hoisted(() => ({ p: null as never }));")[0]?.marcador).toBe(
      false,
    );
  });

  it("un comentario que NOMBRA la construcción no cuenta", () => {
    const comentarios =
      "// x as unknown as T\n/* y as never */\n// <string>(<unknown>1)\n/** <never>z */";
    expect(sinComprobar(comentarios, "a.ts")).toEqual([]);
    expect(sinComprobar(comentarios, "a.tsx")).toEqual([]);
  });
});
