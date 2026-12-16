/**
 * EL FORMATEADOR ÚNICO (Fase 11 · P1): toda fecha, hora, importe y número que ve una persona sale de
 * `src/lib/formato.ts`, con idioma y zona obligatorios; a un usuario o una empresa no se le dice «UTC».
 *
 * Lo que se fija:
 *  1. EL CENSO: fuera de `lib/formato` no queda ni un `toLocale…` ni un `Intl.*Format` en `src/` (el
 *     código, sin comentarios). Uno nuevo se pone rojo NOMBRANDO el fichero.
 *  2. «UTC» NO SE VE en las pantallas de usuario o empresa (ni en sus mensajes de API ni en el copy de
 *     `constants`). El panel sí lo dice (`fechaPanel`), y por eso queda fuera.
 *  3. LAS VARIANTES CON NOMBRE PROPIO, solo donde tocan: `formatearDiaClave` (claves de día UTC),
 *     `fechaPanel`/`numeroPanel` (solo el panel), `IDIOMA_DEL_EQUIPO` y `IDIOMA_SIN_PETICION`.
 *  4. EL MECANISMO DE ZONA: el layout pone el script de la cookie y el proveedor; la cookie se valida.
 *  5. LA SALIDA EN ESPAÑOL NO CAMBIA: cada estilo da exactamente lo que daba la llamada que sustituye.
 *
 * El 6º diente —llamar al formateador sin idioma o sin zona NO COMPILA— vive en
 * `formato-tipos.test.ts`, y lo comprueba `tsc` (el pre-commit), no vitest.
 *
 * Para romperlo a propósito: añadir un `toLocaleString("es-ES")` en un componente (rojo el 1, con su
 * fichero); escribir «medianoche UTC» en una pantalla de usuario (rojo el 2).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  componentesEnZona,
  estiloSinHora,
  formatearCompacto,
  formatearMegabytes,
  formatearDecimal,
  formatearDiaClave,
  formatearFecha,
  formatearFechaParaQuienMira,
  formatearImporte,
  formatearMarcador,
  formatearNumero,
  horaDelReinicioDiario,
  partesDeImporte,
  ZONA_MADRID,
  ZONA_UTC,
  zonaHoraria,
} from "../src/lib/formato";
import { SCRIPT_ZONA, ZONA_COOKIE, zonaDesdeCookie } from "../src/lib/zona-espectador";

const RAIZ = path.resolve(__dirname, "..");
const SRC = path.join(RAIZ, "src");

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}
const rel = (f: string) => path.relative(RAIZ, f).split(path.sep).join("/");
/** Sin comentarios: el docblock que EXPLICA la regla no puede contar como infracción. */
const soloCodigo = (s: string) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const TODOS = ficheros(SRC).map((f) => ({
  rel: rel(f),
  codigo: soloCodigo(readFileSync(f, "utf8")),
}));

// ---------------------------------------------------------------------------------------------------
// 1. El censo
// ---------------------------------------------------------------------------------------------------

const FORMATEO =
  /\.toLocale(?:Date|Time)?String\(|\bIntl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|PluralRules|ListFormat)\b/;

describe("1 · un solo sitio formatea", () => {
  it("el detector distingue (si no, el censo no prueba nada)", () => {
    expect(FORMATEO.test('n.toLocaleString("es-ES")')).toBe(true);
    expect(FORMATEO.test("d.toLocaleDateString()")).toBe(true);
    expect(FORMATEO.test('new Intl.NumberFormat("en-US")')).toBe(true);
    expect(FORMATEO.test("Intl.DateTimeFormat().resolvedOptions()")).toBe(true);
    expect(FORMATEO.test("formatearNumero(n, idioma)")).toBe(false);
  });

  it("fuera de `lib/formato`, ningún `toLocale…` ni `Intl.*Format` en src/", () => {
    expect(TODOS.length).toBeGreaterThan(300);
    const fuera = TODOS.filter(
      (f) => f.rel !== "src/lib/formato.ts" && FORMATEO.test(f.codigo),
    ).map((f) => f.rel);
    expect(fuera).toEqual([]);
  });
});

/**
 * UN TAMAÑO O UNA CIFRA COMPACTA ESCRITOS A MANO (P5b2b): una unidad pegada a una cifra interpolada
 * (`${…} MB`, `${…}K`, `${…}M`) o un `toFixed` con unidad. Así salían «12.3 MB» y «12.4K» también en
 * español; ahora los dan `formatearMegabytes` y `formatearCompacto`, con la forma del idioma.
 */
const A_MANO = /\$\{[^}]*\}\s?(?:[KMG]B|K|M|k)`|\.toFixed\(\d\)[^`\n]{0,3}\s?[KMG]B\b/;

/**
 * Las excepciones, una a una y con su motivo. `premioCorto` («$8.4k») es DINERO, y el dinero se escribe
 * igual en todos los idiomas por regla de la casa (`formatearImporte`, en inglés de EE. UU.).
 */
const A_MANO_PERMITIDO: Record<string, string> = {
  "src/lib/portada.ts": "premioCorto: dinero, en-US en todos los idiomas",
};

describe("1 bis · tamaños y cifras compactas, del formateador", () => {
  it("el detector distingue (si no, el censo no prueba nada)", () => {
    expect(A_MANO.test("const toMB = (b) => `${(b / MB).toFixed(1)} MB`;")).toBe(true);
    expect(A_MANO.test("return `${redondea1(n / 1000)}K`;")).toBe(true);
    expect(A_MANO.test("return `${redondea1(n / 1_000_000)}M`;")).toBe(true);
    expect(A_MANO.test("formatearMegabytes(fichero.size, idioma)")).toBe(false);
    expect(A_MANO.test("`${x.toFixed(2)}deg`")).toBe(false);
    expect(A_MANO.test("`${n}%`")).toBe(false);
  });

  it("y los dos de siempre salen ya con la forma del idioma", () => {
    expect(formatearMegabytes(12.34 * 1024 * 1024, "es")).toBe("12,3 MB");
    expect(formatearMegabytes(12.34 * 1024 * 1024, "en")).toBe("12.3 MB");
    expect(formatearCompacto(999, "es")).toBe("999");
    expect(formatearCompacto(12_400, "es").replace(/\s/g, " ")).toBe("12,4 mil");
    expect(formatearCompacto(12_400, "en")).toBe("12.4K");
    expect(formatearCompacto(1_200_000, "es").replace(/\s/g, " ")).toBe("1,2 M");
  });

  it("fuera de `lib/formato`, nadie escribe un tamaño ni una cifra compacta a mano", () => {
    const fuera = TODOS.filter(
      (f) =>
        f.rel !== "src/lib/formato.ts" && !(f.rel in A_MANO_PERMITIDO) && A_MANO.test(f.codigo),
    ).map((f) => f.rel);
    expect(fuera).toEqual([]);
  });
});

/**
 * LAS CIFRAS DE CRÉDITOS DEL PORTAL, CON SU SEPARADOR DE MILES (aprobado por Junior el 26 nov): el saldo,
 * lo comprometido, lo que queda, el coste, los créditos por día y el total de retos salen del
 * formateador («12.485»; es-ES no agrupa las de cuatro cifras: «1335»). Pintadas a pelo —un
 * `String(saldo)` o un `{c.creditosPorDia}` en JSX— salían «12485».
 */
const CIFRA_A_PELO =
  /String\((?:saldo|comprometido|coste|tarifa|disponible|props\.saldo|props\.comprometido|c\.creditosPorDia|totales\.retos|CREDITOS_POR_DIA\[[^\]]*\]|tarifaPorDia\([^)]*\)|Math\.max\(0, saldo - comprometido\))\)|\{c\.creditosPorDia\}/;
const DEL_PORTAL = (r: string) =>
  r.startsWith("src/app/(app)/(shell)/empresa/") || r === "src/textos/publicidad.ts";

describe("1 ter · las cifras de créditos del portal, del formateador", () => {
  it("el detector distingue (si no, el censo no prueba nada)", () => {
    expect(CIFRA_A_PELO.test("saldo: String(saldo),")).toBe(true);
    expect(CIFRA_A_PELO.test("<td>{c.creditosPorDia}</td>")).toBe(true);
    expect(CIFRA_A_PELO.test("cuantos: String(totales.retos)")).toBe(true);
    expect(CIFRA_A_PELO.test("saldo: cifra(saldo),")).toBe(false);
    expect(CIFRA_A_PELO.test('cuerpo.set("dias", String(nDias));')).toBe(false);
  });

  it("ninguna se pinta a pelo en el portal", () => {
    const portal = TODOS.filter((f) => DEL_PORTAL(f.rel));
    expect(portal.length).toBeGreaterThan(15);
    expect(portal.filter((f) => CIFRA_A_PELO.test(f.codigo)).map((f) => f.rel)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------
// 2. «UTC» no se le dice a un usuario ni a una empresa
// ---------------------------------------------------------------------------------------------------

/**
 * «UTC» dentro de un TEXTO: una cadena, una plantilla o el texto de JSX. No el código (`ZONA_UTC`,
 * `Date.UTC`). El texto de JSX puede empezar tras una etiqueta (`>`) o tras una expresión (`}`) y
 * acabar en otra etiqueta (`<`) o en otra expresión (`{`): la primera versión de este detector solo
 * miraba `>…<` y dejó pasar «…no caducan. Se cuenta en UTC.» detrás de un `{cuandoSeReinicia(...)}`
 * (lo cazó el diente).
 */
const UTC_EN_TEXTO =
  /(["'`])(?:(?!\1)[^\\\n]|\\.)*(?<![.\w])UTC\b(?:(?!\1)[^\\\n]|\\.)*\1|[>}][^<>{}"'`]*(?<![.\w])UTC\b[^<>{}"'`]*[<{]/;

/** Lo que ve un usuario o una empresa: sus pantallas, sus componentes, sus rutas y el copy. */
const DE_USUARIO = (r: string) =>
  r.startsWith("src/app/(app)/") ||
  r.startsWith("src/components/") ||
  r.startsWith("src/app/api/") ||
  r === "src/config/constants.ts";

/** Código que NOMBRA la zona UTC sin enseñarla (constantes de cálculo, no copy). */
const CODIGO_NO_COPY = [/RESET_TIMEZONE = "UTC"/];

describe("2 · a un usuario o una empresa no se le dice «UTC»", () => {
  it("el detector distingue texto de código", () => {
    expect(UTC_EN_TEXTO.test('"se reinicia a medianoche UTC."')).toBe(true);
    expect(UTC_EN_TEXTO.test("<p>Hasta (UTC)</p>")).toBe(true);
    // Texto de JSX DETRÁS de una expresión: el caso que se escapaba.
    expect(UTC_EN_TEXTO.test("{cuando(x)}. Se cuenta en UTC.\n      </p>")).toBe(true);
    expect(UTC_EN_TEXTO.test("formatearFecha(x, idioma, ZONA_UTC, estilo)")).toBe(false);
    expect(UTC_EN_TEXTO.test("Date.UTC(2026, 0, 1)")).toBe(false);
    expect(UTC_EN_TEXTO.test("}\n  const d = Date.UTC(a, b, c);\n  if (d) {")).toBe(false);
  });

  it("ninguna pantalla, componente, ruta o copy de usuario/empresa contiene «UTC» en un texto", () => {
    const culpables = TODOS.filter((f) => DE_USUARIO(f.rel))
      .filter((f) => {
        let c = f.codigo;
        for (const re of CODIGO_NO_COPY) c = c.replace(re, "");
        return UTC_EN_TEXTO.test(c);
      })
      .map((f) => f.rel);
    expect(culpables).toEqual([]);
  });

  it("y el panel SÍ lo dice: `fechaPanel` pone « UTC» a toda hora", async () => {
    const { fechaPanel } = await import("../src/app/panel/formato-panel");
    expect(fechaPanel("2026-11-13T14:30:00Z", "diaFijoMesHora")).toMatch(/ UTC$/);
    // Un día no tiene zona que leer: sin hora, sin la marca.
    expect(fechaPanel("2026-11-13T14:30:00Z", "numericaFija")).not.toMatch(/UTC/);
  });
});

// ---------------------------------------------------------------------------------------------------
// 3. Las variantes con nombre propio, solo donde tocan
// ---------------------------------------------------------------------------------------------------

const usan = (re: RegExp) => TODOS.filter((f) => re.test(f.codigo)).map((f) => f.rel);

describe("3 · el censo de las variantes con nombre propio", () => {
  it("`fechaPanel` y `numeroPanel`: solo el panel", () => {
    const fuera = usan(/\b(?:fechaPanel|numeroPanel)\(/).filter(
      (r) => !r.startsWith("src/app/panel/"),
    );
    expect(fuera).toEqual([]);
  });

  it("`IDIOMA_DEL_EQUIPO`: el panel y lo que se escribe al admin", () => {
    const PERMITIDOS = [
      "src/lib/formato.ts",
      "src/app/panel/formato-panel.ts",
      "src/server/services/resumen-admin.ts",
      "src/server/jobs/aviso-capacidad.ts",
      // P5b1: el panel (no se traduce) y la página interna de verificación reciben sus textos de
      // cliente siempre en el idioma del equipo.
      "src/app/panel/layout.tsx",
      "src/app/reproduccion-test/[id]/page.tsx",
      // P7: `correoAlEquipo` lo fija, y el aviso de una campaña pausada por denuncias pinta su HTML en
      // él (los correos al equipo, siempre en castellano; los censa `correos-idioma`).
      "src/server/email/correo.ts",
      "src/server/services/denuncias.ts",
      // PCI: la cuenta de cobro se valida con los requisitos de Wise en castellano para GUARDAR sus
      // etiquetas, que son las que lee el equipo en el panel al pagar (las reglas no cambian con el
      // idioma; la persona ve las suyas en el formulario).
      "src/server/services/cuenta-cobro.ts",
    ];
    expect(usan(/\bIDIOMA_DEL_EQUIPO\b/).filter((r) => !PERMITIDOS.includes(r))).toEqual([]);
  });

  it("`IDIOMA_SIN_PETICION`: solo los correos que no nacen de una petición, y nombrados", () => {
    const PERMITIDOS = [
      "src/lib/formato.ts",
      // (P7: `publicidad-moderacion` ya no: la fecha del correo va en el idioma de la empresa.)
      // P5c1: el idioma de una cuenta SIN petición (para los correos de la P7): el que eligió o este.
      "src/server/services/idioma-usuario.ts",
    ];
    expect(usan(/\bIDIOMA_SIN_PETICION\b/).filter((r) => !PERMITIDOS.includes(r))).toEqual([]);
  });

  it("`formatearDiaClave`: solo donde se pinta una CLAVE de día UTC (campañas, métricas, series)", () => {
    const PERMITIDOS = [
      "src/lib/formato.ts",
      "src/app/(app)/(shell)/empresa/publicidad/page.tsx",
      "src/app/(app)/(shell)/empresa/publicidad/[id]/page.tsx",
      "src/app/(app)/(shell)/empresa/publicidad/[id]/informe-campana.tsx",
      "src/app/(app)/(shell)/empresa/publicidad/[id]/acciones-campana.tsx",
      "src/app/panel/retos/[id]/rendimiento-tiempo.tsx",
      "src/server/services/publicidad-moderacion.ts",
      "src/server/services/resumen-admin.ts",
    ];
    expect(usan(/\bformatearDiaClave\(/).filter((r) => !PERMITIDOS.includes(r))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------
// 4. El mecanismo de zona
// ---------------------------------------------------------------------------------------------------

describe("4 · la zona de quien mira: cookie escrita en el navegador, validada y leída en servidor", () => {
  const layout = soloCodigo(readFileSync(path.join(SRC, "app", "layout.tsx"), "utf8"));

  it("el layout raíz pone el script de la cookie en el <head> y el proveedor alrededor del cuerpo", () => {
    expect(layout).toMatch(/<script dangerouslySetInnerHTML=\{\{ __html: SCRIPT_ZONA \}\} \/>/);
    // P5b1: además, el idioma de los textos (el pseudo-idioma `xx` en desarrollo).
    // P5c1: y los idiomas que se pueden elegir (con uno solo, ningún selector).
    expect(layout).toMatch(
      /<FormatoProvider\s+idioma=\{idioma\}\s+zona=\{zona\}\s+idiomaTextos=\{idiomaTextos\}\s+idiomasServidos=\{idiomasServidos\}\s*>/,
    );
  });

  it("el script lee la zona del navegador y escribe la cookie, sin romper nada si falla", () => {
    expect(SCRIPT_ZONA).toContain("Intl.DateTimeFormat().resolvedOptions().timeZone");
    expect(SCRIPT_ZONA).toContain(`${ZONA_COOKIE}=`);
    expect(SCRIPT_ZONA).toMatch(/^try\{[\s\S]*\}catch\(e\)\{\}$/);
    expect(SCRIPT_ZONA.length).toBeLessThan(400);
  });

  it("la cookie se VALIDA: una zona de verdad pasa; basura, vacío o inyección dan null", () => {
    expect(zonaDesdeCookie(encodeURIComponent("Europe/Madrid"))).toBe("Europe/Madrid");
    expect(zonaDesdeCookie("America%2FArgentina%2FBuenos_Aires")).toBe(
      "America/Argentina/Buenos_Aires",
    );
    for (const raro of [undefined, "", "Marte/Olympus", "%E0%A4%A", "UTC;alert(1)", "../etc"]) {
      expect(zonaDesdeCookie(raro), String(raro)).toBeNull();
    }
    expect(zonaHoraria(42)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------
// 5. La salida en español no cambia
// ---------------------------------------------------------------------------------------------------

describe("5 · lo que se ve en español es EXACTAMENTE lo de antes", () => {
  const instante = new Date("2026-11-05T14:07:00.000Z");
  const antes = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("es-ES", { ...o, timeZone: "UTC" }).format(instante);

  it("números corrientes, decimales y marcador", () => {
    expect(formatearNumero(1234, "es")).toBe((1234).toLocaleString("es-ES"));
    expect(formatearNumero(12345, "es")).toBe((12345).toLocaleString("es-ES"));
    expect(formatearDecimal(2, "es", 1)).toBe("2,0");
    // El marcador agrupa SIEMPRE, con coma: decisión de marca.
    expect(formatearMarcador(1234, "es")).toBe("1,234");
  });

  it("importes en céntimos, USD, «$1,250.00» (invariante 5)", () => {
    expect(formatearImporte(125000, "es", "USD")).toBe("$1,250.00");
    expect(
      partesDeImporte(125000, "es", "USD")
        .map((p) => p.value)
        .join(""),
    ).toBe("$1,250.00");
  });

  it("cada estilo de fecha da lo mismo que las opciones que sustituye", () => {
    const Z = ZONA_UTC;
    expect(formatearFecha(instante, "es", Z, "numerica")).toBe(
      instante.toLocaleDateString("es-ES", { timeZone: "UTC" }),
    );
    expect(formatearFecha(instante, "es", Z, "numericaFija")).toBe(
      antes({ day: "2-digit", month: "2-digit", year: "numeric" }),
    );
    expect(formatearFecha(instante, "es", Z, "diaMesAno")).toBe(
      antes({ day: "numeric", month: "short", year: "numeric" }),
    );
    expect(formatearFecha(instante, "es", Z, "diaFijoMesAno")).toBe(
      antes({ day: "2-digit", month: "short", year: "numeric" }),
    );
    expect(formatearFecha(instante, "es", Z, "diaFijoMesHora")).toBe(
      antes({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }),
    );
    expect(formatearFecha(instante, "es", Z, "medioHora")).toBe(
      antes({ dateStyle: "medium", timeStyle: "short" }),
    );
    expect(formatearFecha(instante, "es", Z, "diaMesLargoAno")).toBe(
      antes({ day: "numeric", month: "long", year: "numeric" }),
    );
  });

  it("una CLAVE de día UTC es su día en cualquier zona (el «día 7» de una campaña no es el 6)", () => {
    expect(formatearDiaClave("2026-11-07", "es", "diaMes")).toBe("7 nov");
    expect(formatearDiaClave(new Date("2026-11-07T00:00:00.000Z"), "es", "diaMesAno")).toBe(
      "7 nov 2026",
    );
  });

  it("para quien mira: con zona, su hora; SIN zona, ni una hora inventada", () => {
    const madrid = formatearFechaParaQuienMira(instante, "es", ZONA_MADRID, "diaMesAnoHora");
    expect(madrid).toContain("15:07"); // Madrid en noviembre: UTC+1
    const sinZona = formatearFechaParaQuienMira(instante, "es", null, "diaMesAnoHora");
    expect(sinZona).toBe(formatearFecha(instante, "es", ZONA_UTC, estiloSinHora("diaMesAnoHora")));
    expect(sinZona).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it("la hora del reinicio diario, en la de quien mira, con su horario de verano", () => {
    const invierno = new Date("2026-11-13T10:00:00.000Z");
    const verano = new Date("2026-07-13T10:00:00.000Z");
    expect(horaDelReinicioDiario(invierno, "es", ZONA_MADRID)).toBe("01:00");
    expect(horaDelReinicioDiario(verano, "es", ZONA_MADRID)).toBe("02:00");
    expect(horaDelReinicioDiario(invierno, "es", zonaHoraria("Asia/Tokyo")!)).toBe("09:00");
    expect(horaDelReinicioDiario(invierno, "es", zonaHoraria("America/Bogota")!)).toBe("19:00");
    expect(horaDelReinicioDiario(invierno, "es", ZONA_UTC)).toBe("00:00");
  });

  it("las cifras de un instante en una zona, para calcular", () => {
    expect(componentesEnZona("2026-11-13T23:30:00Z", ZONA_MADRID)).toEqual({
      ano: 2026,
      mes: 11,
      dia: 14,
      hora: 0,
      minuto: 30,
    });
  });
});
