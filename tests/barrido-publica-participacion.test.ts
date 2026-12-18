/**
 * EL BARRIDO DE ABANDONADOS TAMBIÉN PUBLICA LA PARTICIPACIÓN (PF, 4 dic).
 *
 * El fallo: `reconciliarVideosAbandonados` rescataba a PUBLISHED un vídeo que sí había terminado en
 * Bunny, pero la llamada que publica su participación vivía solo en el bucle del sondeo de
 * confirmación. El vídeo quedaba publicado y su `Submission` en PENDING: invisible en el reto para
 * siempre. Ahora cuelga del ÚNICO punto por el que un vídeo sale de PENDING, `aplicarTransicion`.
 *
 *  1. Rescate de una PRIMERA participación → la `Submission` pasa a PUBLISHED.
 *  2. Rescate de un REEMPLAZO → se completa el swap (la participación apunta al vídeo nuevo).
 *  3. Dos barridos seguidos → un solo efecto (un aviso, un swap, un borrado encolado).
 *  4. Censo: ninguna escritura de `status: "PUBLISHED"` en `Video` fuera de `aplicarTransicion`, y
 *     `aplicarTransicion` llama a `publicarParticipacionSiProcede`.
 *
 * UNA EXCEPCIÓN DECLARADA (PQA-2): `restaurarParticipacion` devuelve a PUBLISHED un vídeo que moderación
 * retiró. No saca nada de PENDING —parte de REMOVED, y solo de uno que ya se publicó una vez (con
 * duración)—, así que no compite con `aplicarTransicion`. Se fija que su `where` exija REMOVED.
 *
 * Para romperlo: quitar la llamada de `aplicarTransicion` (rojos 1, 2 y 4); escribir
 * `status: "PUBLISHED"` en un `video.update` de otro fichero (rojo 4); quitar el `status: "REMOVED"`
 * del `where` de restaurar (rojo 4).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";
import type { ClienteBunny } from "../src/server/services/bunny";
import { reconciliarVideosAbandonados } from "../src/server/services/video-reconciliacion";
import { generarPublicCode } from "../src/server/services/reto-codigo";

import { createTestPrisma, crearUsuario, resetDb } from "./helpers/db";
import { falso } from "./helpers/valores-falsos";

const CONFIG = { libraryId: "12345", apiKey: falso("api-bunny-barrido") };
const UMBRAL = 2 * 60 * 60 * 1000;
const opts = { maxEdadMs: UMBRAL, lote: 100, maxSeg: 90 };
const viejo = () => new Date(Date.now() - 3 * 60 * 60 * 1000);

/** Bunny dice «Finished» para todo: el barrido rescata cada PENDING vieja. */
const bunnyTerminado: ClienteBunny = {
  crearVideo: async () => ({ guid: "no-usado" }),
  getVideo: async () => ({ status: 4, length: 30, thumbnailFileName: null }),
  listVideos: async () => ({ items: [], totalItems: 0 }),
  deleteVideo: async () => {},
  setThumbnail: async () => {},
};

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
});

async function retoAbierto(): Promise<string> {
  const admin = await crearUsuario(prisma);
  const reto = await prisma.challenge.create({
    data: {
      title: "Reto",
      slug: "reto",
      publicCode: generarPublicCode(),
      category: "fitness",
      status: "PUBLISHED",
      prizeCurrency: "USD",
      startsAt: new Date(Date.now() - 3_600_000),
      deadline: new Date(Date.now() + 86_400_000),
      createdById: admin,
    },
    select: { id: true },
  });
  return reto.id;
}

const barrer = () => reconciliarVideosAbandonados(prisma, bunnyTerminado, CONFIG, opts);

describe("el barrido de abandonados publica la participación", () => {
  it("primera participación: vídeo rescatado → Submission PUBLISHED", async () => {
    const challengeId = await retoAbierto();
    const userId = await crearUsuario(prisma);
    const v = await prisma.video.create({
      data: { userId, bunnyVideoId: "g-primera", status: "PENDING", createdAt: viejo() },
      select: { id: true },
    });
    await prisma.submission.create({ data: { challengeId, userId, videoId: v.id } });

    const r = await barrer();
    expect(r.rescatados).toBe(1);
    expect(await prisma.submission.findUnique({ where: { videoId: v.id } })).toMatchObject({
      status: "PUBLISHED",
    });
  });

  it("reemplazo: vídeo nuevo rescatado → el swap se completa", async () => {
    const challengeId = await retoAbierto();
    const userId = await crearUsuario(prisma);
    const anterior = await prisma.video.create({
      data: { userId, bunnyVideoId: "g-anterior", status: "PUBLISHED" },
      select: { id: true },
    });
    const sub = await prisma.submission.create({
      data: { challengeId, userId, videoId: anterior.id, status: "PUBLISHED" },
      select: { id: true },
    });
    const nuevo = await prisma.video.create({
      data: {
        userId,
        bunnyVideoId: "g-nuevo",
        status: "PENDING",
        createdAt: viejo(),
        reemplazaSubmissionId: sub.id,
      },
      select: { id: true },
    });

    await barrer();
    expect(await prisma.submission.findUnique({ where: { id: sub.id } })).toMatchObject({
      videoId: nuevo.id,
      status: "PUBLISHED",
    });
    expect(
      await prisma.video.findUnique({
        where: { id: anterior.id },
        select: { status: true },
      }),
    ).toEqual({ status: "REMOVED" });
  });

  it("dos barridos seguidos → un solo efecto", async () => {
    const challengeId = await retoAbierto();
    const userId = await crearUsuario(prisma);
    const anterior = await prisma.video.create({
      data: { userId, bunnyVideoId: "g-a", status: "PUBLISHED" },
      select: { id: true },
    });
    const sub = await prisma.submission.create({
      data: { challengeId, userId, videoId: anterior.id, status: "PUBLISHED" },
      select: { id: true },
    });
    const nuevo = await prisma.video.create({
      data: {
        userId,
        bunnyVideoId: "g-b",
        status: "PENDING",
        createdAt: viejo(),
        reemplazaSubmissionId: sub.id,
      },
      select: { id: true },
    });

    const primero = await barrer();
    const segundo = await barrer();
    expect(primero.rescatados).toBe(1);
    expect(segundo).toMatchObject({ revisados: 0, rescatados: 0 });
    // Un aviso de «vídeo listo», un borrado del vídeo reemplazado, y la participación en el nuevo.
    expect(await prisma.notification.count({ where: { userId } })).toBe(1);
    expect(await prisma.job.count({ where: { type: "BUNNY_DELETE_VIDEO" } })).toBe(1);
    expect(await prisma.submission.findUnique({ where: { id: sub.id } })).toMatchObject({
      videoId: nuevo.id,
    });
  });
});

// ── el censo: un solo punto publica un vídeo ─────────────────────────────────────────────────────

const RAIZ = path.join(process.cwd(), "src");
const PUNTO_UNICO = {
  fichero: "src/server/services/video-confirmacion.ts",
  funcion: "aplicarTransicion",
};
/** La única otra escritura permitida: restaurar una retirada de moderación (parte de REMOVED). */
const RESTAURAR = {
  fichero: "src/server/services/participacion-restaurar.ts",
  funcion: "restaurarParticipacion",
};
const OPERACIONES = new Set(["update", "updateMany", "upsert", "create", "createMany"]);

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** ¿El texto (sin comentarios) asigna `status` = "PUBLISHED"? */
const asignaPublicado = (texto: string) => /\bstatus\s*:\s*["']PUBLISHED["']/.test(texto);

/** El texto de la declaración de `nombre` en el bloque más cercano que la tenga ("" si no hay). */
function declaracionDe(nombre: string, desde: ts.Node, sf: ts.SourceFile): string {
  for (let p: ts.Node | undefined = desde.parent; p; p = p.parent) {
    const sentencias = ts.isBlock(p) || ts.isSourceFile(p) ? p.statements : null;
    if (!sentencias) continue;
    for (const s of sentencias) {
      if (!ts.isVariableStatement(s)) continue;
      const d = s.declarationList.declarations.find(
        (x) => ts.isIdentifier(x.name) && x.name.text === nombre,
      );
      if (d?.initializer) return d.initializer.getText(sf);
    }
  }
  return "";
}

/** La función con nombre que contiene al nodo (o «(módulo)»). */
function funcionDe(n: ts.Node): string {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name)
      return p.name.getText();
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer) {
      if (ts.isArrowFunction(p.initializer) || ts.isFunctionExpression(p.initializer)) {
        return p.name.text;
      }
    }
  }
  return "(módulo)";
}

/** Las escrituras de `status: "PUBLISHED"` en Video: `<x>.video.<op>(…)` y SQL crudo, con su sitio. */
function escriturasPublicado(): { fichero: string; funcion: string; donde: string }[] {
  const res: { fichero: string; funcion: string; donde: string }[] = [];
  for (const abs of ficheros(RAIZ)) {
    const fichero = path.relative(process.cwd(), abs).replaceAll("\\", "/");
    const sf = ts.createSourceFile(abs, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
    const visitar = (n: ts.Node): void => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        OPERACIONES.has(n.expression.name.text) &&
        ts.isPropertyAccessExpression(n.expression.expression) &&
        n.expression.expression.name.text === "video"
      ) {
        // SOLO lo que se ESCRIBE: `data` (y `create`/`update` de un `upsert`), nunca el `where`, que
        // filtra por PUBLISHED en muchos sitios legítimos. El valor puede ir escrito en la llamada o
        // en una variable de la misma función (como en `aplicarTransicion`): se resuelve su declaración.
        const arg = n.arguments[0];
        const escritos: string[] = [];
        let donde = "";
        if (arg && ts.isObjectLiteralExpression(arg)) {
          for (const prop of arg.properties) {
            const nombre = prop.name?.getText(sf);
            if (nombre === "where" && ts.isPropertyAssignment(prop)) {
              donde = prop.initializer.getText(sf);
            }
            if (nombre !== "data" && nombre !== "create" && nombre !== "update") continue;
            const valor = ts.isPropertyAssignment(prop)
              ? prop.initializer
              : ts.isShorthandPropertyAssignment(prop)
                ? prop.name
                : undefined;
            if (!valor) continue;
            if (ts.isIdentifier(valor)) escritos.push(declaracionDe(valor.text, n, sf));
            else escritos.push(valor.getText(sf));
          }
        } else if (arg) {
          // Un argumento que no es un literal (una variable entera): se mira su declaración.
          escritos.push(ts.isIdentifier(arg) ? declaracionDe(arg.text, n, sf) : arg.getText(sf));
        }
        if (escritos.some(asignaPublicado)) res.push({ fichero, funcion: funcionDe(n), donde });
      }
      if (
        ts.isNoSubstitutionTemplateLiteral(n) ||
        ts.isTemplateExpression(n) ||
        ts.isStringLiteral(n)
      ) {
        const t = n.getText(sf);
        if (/UPDATE\s+`?Video`?\s+SET[\s\S]*PUBLISHED/i.test(t)) {
          res.push({ fichero, funcion: funcionDe(n), donde: "" });
        }
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return res;
}

describe("un solo punto publica un vídeo, y publica su participación", () => {
  const escrituras = escriturasPublicado();

  it("el detector ve la escritura de `aplicarTransicion` (control: no mira al vacío)", () => {
    expect(escrituras.map(({ fichero, funcion }) => ({ fichero, funcion }))).toContainEqual(
      PUNTO_UNICO,
    );
  });

  it("ninguna otra escritura pone un Video en PUBLISHED", () => {
    const es = (e: { fichero: string; funcion: string }, x: typeof PUNTO_UNICO) =>
      e.fichero === x.fichero && e.funcion === x.funcion;
    expect(
      escrituras
        .filter((e) => !es(e, PUNTO_UNICO) && !es(e, RESTAURAR))
        .map(({ fichero, funcion }) => ({ fichero, funcion })),
    ).toEqual([]);
  });

  it("la excepción (restaurar) solo parte de REMOVED: no saca ningún vídeo de PENDING", () => {
    const deRestaurar = escrituras.filter(
      (e) => e.fichero === RESTAURAR.fichero && e.funcion === RESTAURAR.funcion,
    );
    expect(deRestaurar.length, "el detector ya no ve la escritura de restaurar").toBeGreaterThan(0);
    for (const e of deRestaurar) expect(e.donde).toMatch(/\bstatus\s*:\s*["']REMOVED["']/);
  });

  it("`aplicarTransicion` publica la participación", () => {
    const src = readFileSync(path.join(process.cwd(), PUNTO_UNICO.fichero), "utf8");
    const sf = ts.createSourceFile("c.ts", src, ts.ScriptTarget.Latest, true);
    const fn = sf.statements.find(
      (s): s is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(s) && s.name?.text === PUNTO_UNICO.funcion,
    );
    expect(fn, "ya no existe `aplicarTransicion`").toBeDefined();
    // Sobre el CUERPO sin comentarios: el docblock la nombra al explicarlo.
    const cuerpo = ts
      .createPrinter({ removeComments: true })
      .printNode(ts.EmitHint.Unspecified, fn!, sf);
    expect(cuerpo).toMatch(/publicarParticipacionSiProcede\s*\(/);
  });
});
