/**
 * TODAS LAS FASES SMTP QUE NODEMAILER PUEDE ESCRIBIR, CLASIFICADAS A PROPÓSITO (PNX, 2026-12-11).
 *
 * El worker decide si un SEND_EMAIL fallido se reintenta mirando `error.command`, la FASE en la que
 * falló (`esAmbiguo`). La lista de fases limpias se escribió a mano y se quedó corta: decía "AUTH" y
 * nodemailer escribe "AUTH LOGIN"/"AUTH PLAIN"/…, y faltaba "STARTTLS". Un 454 temporal al iniciar
 * sesión dejaba el correo en FAILED y nadie lo vio, porque los tests fabricaban el error con la fase
 * que el test ya sabía.
 *
 * Aquí la lista sale de la LIBRERÍA INSTALADA: se lee su `smtp-connection` (el fichero que resuelve
 * `nodemailer/lib/smtp-connection`; en la 10 vive en `dist/cjs/…`) y se sacan por AST todas las
 * fases que pasa como último argumento de `_formatError(…)` / `_onError(…)` y las que asigna a
 * `.command`. Cada una tiene que estar en `CLASIFICACION` con su porqué, y `esAmbiguo` tiene que
 * decir lo mismo que la tabla. Si una versión futura estrena una fase, o la escribe de una forma
 * nueva (una variable, una plantilla), esto se pone rojo AL ACTUALIZAR.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { esAmbiguo } from "../src/server/jobs/worker";

/** Lo compuesto `'AUTH ' + método` se censa con este nombre. */
const AUTH_CON_METODO = "AUTH <método>";

type Clase = { limpia: boolean; porque: string; ejemplos?: string[] };

const ANTES_DE_LOS_DATOS =
  "anterior al envío del mensaje: no ha salido ni un byte, reintentar no duplica";

const CLASIFICACION: Record<string, Clase> = {
  CONN: { limpia: true, porque: `conexión, saludo o TLS directo; ${ANTES_DE_LOS_DATOS}` },
  EHLO: { limpia: true, porque: ANTES_DE_LOS_DATOS },
  HELO: { limpia: true, porque: ANTES_DE_LOS_DATOS },
  LHLO: { limpia: true, porque: `el EHLO de LMTP; ${ANTES_DE_LOS_DATOS}` },
  STARTTLS: { limpia: true, porque: `subida a TLS en el 587; ${ANTES_DE_LOS_DATOS}` },
  [AUTH_CON_METODO]: {
    limpia: true,
    porque: `inicio de sesión (un 454 o un 535 del proveedor); ${ANTES_DE_LOS_DATOS}`,
    ejemplos: ["AUTH LOGIN", "AUTH PLAIN", "AUTH CRAM-MD5", "AUTH XOAUTH2", "AUTH ", "AUTH"],
  },
  "AUTH LOGIN": { limpia: true, porque: "inicio de sesión LOGIN; anterior al envío" },
  "AUTH CRAM-MD5": { limpia: true, porque: "inicio de sesión CRAM-MD5; anterior al envío" },
  "AUTH XOAUTH2": { limpia: true, porque: "inicio de sesión XOAUTH2; anterior al envío" },
  RSET: {
    limpia: true,
    porque: `reinicio de sesión ANTES del sobre del siguiente correo (conexión reutilizada); ${ANTES_DE_LOS_DATOS}`,
  },
  "MAIL FROM": { limpia: true, porque: `el remitente del sobre; ${ANTES_DE_LOS_DATOS}` },
  "RCPT TO": { limpia: true, porque: `los destinatarios del sobre; ${ANTES_DE_LOS_DATOS}` },
  DATA: {
    limpia: false,
    porque: "el mensaje y su punto final: el servidor pudo aceptarlo; reintentar puede duplicar",
  },
  API: {
    limpia: false,
    porque:
      "error LOCAL antes de conectar (sin credenciales, sin destinatarios, mensaje vacío): reintentar no lo arregla",
  },
};

/** El `smtp-connection` de la versión INSTALADA, por la misma ruta que usaría quien lo importe. */
const RUTA = createRequire(import.meta.url).resolve("nodemailer/lib/smtp-connection");

/** Las fases, o la forma no reconocida (con su línea), que el fichero escribe como `command`. */
function censarFases(fuente: string): { fases: Set<string>; raras: string[] } {
  const sf = ts.createSourceFile("smtp.js", fuente, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const fases = new Set<string>();
  const raras: string[] = [];
  const linea = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

  /** ¿Está `n` dentro del método con ese nombre? (El reenvío `command` → `command` es interno.) */
  const dentroDe = (n: ts.Node, metodo: string): boolean => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isMethodDeclaration(p) && p.name.getText(sf) === metodo) return true;
    }
    return false;
  };

  const fase = (arg: ts.Expression, n: ts.Node): void => {
    if (ts.isStringLiteral(arg)) {
      fases.add(arg.text);
    } else if (
      ts.isBinaryExpression(arg) &&
      arg.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      ts.isStringLiteral(arg.left) &&
      arg.left.text === "AUTH "
    ) {
      fases.add(AUTH_CON_METODO);
    } else if (
      ts.isIdentifier(arg) &&
      arg.text === "command" &&
      (dentroDe(n, "_onError") || dentroDe(n, "_formatError"))
    ) {
      // Reenvío interno: `_onError(…, command)` → `_formatError(…, command)` → `err.command = command`.
    } else {
      raras.push(`línea ${linea(n)}: ${arg.getText(sf)}`);
    }
  };

  const visitar = (n: ts.Node): void => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ["_formatError", "_onError"].includes(n.expression.name.text) &&
      n.arguments.length >= 4
    ) {
      fase(n.arguments[3]!, n);
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(n.left) &&
      n.left.name.text === "command"
    ) {
      fase(n.right, n);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return { fases, raras };
}

const conFase = (command: string) => Object.assign(new Error("x"), { command });

describe("las fases SMTP de nodemailer, todas clasificadas", () => {
  const { fases, raras } = censarFases(readFileSync(RUTA, "utf8"));

  it("el censo lee el fichero de verdad (no un fichero vacío o movido)", () => {
    expect(RUTA).toMatch(/smtp-connection/);
    expect(
      fases.size,
      "no se encontró ninguna fase: ¿cambió la forma del fichero?",
    ).toBeGreaterThan(8);
  });

  it("ninguna fase se escribe de una forma que el censo no entiende", () => {
    expect(raras, "nodemailer compone una fase de una forma nueva: clasificarla").toEqual([]);
  });

  it("cada fase que escribe nodemailer está en la tabla, y la tabla no tiene sobrantes", () => {
    const sinClasificar = [...fases].filter((f) => !(f in CLASIFICACION)).sort();
    expect(sinClasificar, "fase nueva de nodemailer sin clasificar (limpia o ambigua)").toEqual([]);
    const sobrantes = Object.keys(CLASIFICACION)
      .filter((f) => !fases.has(f))
      .sort();
    expect(sobrantes, "la tabla clasifica una fase que esta versión ya no escribe").toEqual([]);
  });

  it("y el worker dice lo mismo que la tabla, fase por fase", () => {
    for (const [nombre, clase] of Object.entries(CLASIFICACION)) {
      for (const command of clase.ejemplos ?? [nombre]) {
        expect(esAmbiguo(conFase(command)), `${command}: ${clase.porque}`).toBe(!clase.limpia);
      }
    }
  });

  it("lo de fuera de nodemailer, como siempre: sin fase y JOB_TIMEOUT son ambiguos", () => {
    expect(esAmbiguo(new Error("sin fase"))).toBe(true);
    expect(esAmbiguo(Object.assign(new Error("t"), { code: "JOB_TIMEOUT", command: "CONN" }))).toBe(
      true,
    );
    // Un prefijo que solo se PARECE a AUTH no cuela como limpio.
    expect(esAmbiguo(conFase("AUTHX"))).toBe(true);
  });

  describe("el censo, con dientes sintéticos", () => {
    it("una fase literal nueva aparece", () => {
      expect([...censarFases(`x._formatError(m, 'E', s, 'BDAT');`).fases]).toEqual(["BDAT"]);
    });
    it("una forma nueva (plantilla) es rara", () => {
      expect(censarFases("x._onError(m, 'E', s, `AUTH ${y}`);").raras).toHaveLength(1);
    });
    it("una asignación a .command fuera del reenvío interno es rara", () => {
      expect(censarFases(`err.command = otra;`).raras).toHaveLength(1);
    });
  });
});
