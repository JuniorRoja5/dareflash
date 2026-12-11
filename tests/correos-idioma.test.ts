/**
 * LOS CORREOS, EN EL IDIOMA DEL DESTINATARIO (Fase 11 · P7).
 *
 *  1. Cada correo a una persona o a una empresa, en `en` y en `de`: el `lang` del HTML, el asunto, el
 *     cuerpo y el pie salen de SU diccionario (ni una frase del castellano), y TODOS los enlaces llevan
 *     su prefijo (`/de/unlock?…`). En castellano, ningún enlace lleva `/es/`.
 *  2. Decide el DESTINATARIO, leído de la fila que ya se cargaba: una cuenta `de` recibe alemán aunque
 *     quien pide (el registro con un correo que ya existe) venga en inglés; el desbloqueo va en el de la
 *     cuenta bloqueada; el cambio de correo, en el de quien lo cambia; la decisión de empresa, en el de
 *     la dueña.
 *  3. Al registrarse, la preferencia del navegador (`df-idioma-pref`) se guarda en la cuenta y el correo
 *     de verificación va en ella; sin ella, en el de la página (`df-idioma`); sin nada, castellano.
 *  4. Los correos al EQUIPO, siempre en castellano: `correoAlEquipo` solo en sus ficheros, y todo HTML
 *     que llevan se pinta en `IDIOMA_DEL_EQUIPO`. Nada más manda correos sin pasar por la cola.
 *  5. Todo valor que entra en el HTML se ESCAPA: un nombre con `<script>` o `"><img…>` sale como texto.
 *  6. Encolar sin idioma NO COMPILA (los `@ts-expect-error` de abajo: si compilara, `tsc` daría rojo).
 *
 * Para romperlo: un enlace con `new URL("/unlock", appUrl)` sin idioma (rojo 1); `ruta()` que ponga
 * `/es/` (rojo 1); el aviso de cuenta existente en el idioma de la petición (rojo 2); no guardar la
 * preferencia en el alta (rojo 3); el resumen al equipo con `renderCorreoHtml(…, "en")` (rojo 4); quitar
 * un `escapeHtml` de la plantilla (rojo 5).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "../src/generated/prisma/client";

import { contrasenaFalsa, falso } from "./helpers/valores-falsos";

const APP = "https://plataforma.test";
const H = vi.hoisted(() => ({ prisma: null as unknown as PrismaClient }));
vi.mock("@/server/db/client", () => ({
  get prisma() {
    return H.prisma;
  },
}));
vi.mock("@/config/env", () => ({
  env: {
    AUTH_SECRET: falso("auth-secret-correos-idioma"),
    APP_URL: "https://plataforma.test",
    ADMIN_EMAIL: null,
    NODE_ENV: "production",
  },
}));

const { createTestPrisma, crearUsuario, resetDb } = await import("./helpers/db");
const { correoAlEquipo, correoEn } = await import("../src/server/email/correo");
const { enqueueEmail } = await import("../src/server/email/send");
const { textosCorreo } = await import("../src/server/email/plantilla");
const { buildUnlockEmail, requestAccountUnlockEmail } =
  await import("../src/server/auth/account-unlock");
const { buildPasswordResetEmail } = await import("../src/server/auth/password-reset");
const { registerUser } = await import("../src/server/auth/registration");
const { buildVerificationEmail } = await import("../src/server/services/email-verification");
const { correoCuentaExistente } = await import("../src/server/services/aviso-cuenta-existente");
const { correoAviso, correoConfirmacion, solicitarCambioEmail } =
  await import("../src/server/services/cambio-email");
const { altaEmpresaDesdeCero, correoDecisionEmpresa, verificarEmpresa } =
  await import("../src/server/services/empresas");
const { correoDecisionReto, correoPropuestaCaducada } =
  await import("../src/server/services/retos-empresa");
const { correoDeAbsolucion, correoDeRetirada, correoPublicidadEmpresa } =
  await import("../src/server/services/publicidad-moderacion");
const { correoSinSaldo } = await import("../src/server/services/publicidad-cobro");
const { POST: registrar } = await import("../src/app/api/auth/register/route");

type Idioma = "es" | "en" | "de";
type Correo = ReturnType<typeof correoEn>;

const EMAIL = "ana@ejemplo.test";
/** No es un secreto: el «token» del enlace, fijo para que el correo sea comparable. */
const TOK = "abc123fijo";
const HOY = new Date("2026-12-01T00:00:00.000Z");
const MANANA = new Date("2026-12-02T00:00:00.000Z");
const CAMPANA = { email: EMAIL, nombre: "Café Bonito", publicidadId: "pub1", appUrl: APP };

/** Cada correo a una persona o a una empresa, en `idioma`. */
const correos = (idioma: Idioma): Record<string, Correo> => ({
  verificacion: buildVerificationEmail(APP, EMAIL, TOK, idioma),
  restablecer: buildPasswordResetEmail(APP, EMAIL, TOK, idioma),
  desbloqueo: buildUnlockEmail(APP, EMAIL, TOK, idioma),
  "cuenta existente (registro)": correoCuentaExistente(idioma, "REGISTRO", EMAIL, APP),
  "cuenta existente (empresa)": correoCuentaExistente(idioma, "EMPRESA", EMAIL, APP, false),
  "cuenta existente (ya es empresa)": correoCuentaExistente(idioma, "EMPRESA", EMAIL, APP, true),
  "cambio (confirmación)": correoConfirmacion(APP, "nueva@ejemplo.test", TOK, idioma),
  "cambio (aviso)": correoAviso(APP, EMAIL, "nueva@ejemplo.test", idioma),
  "empresa (verificada, regalo)": correoDecisionEmpresa({
    idioma,
    email: EMAIL,
    nombre: "Café Bonito",
    tipoNegocio: "FISICO",
    empresaId: "emp1",
    decision: "VERIFICADA",
    regaloCreditos: 90,
    appUrl: APP,
  }),
  "empresa (verificada, regalo, tipo raro)": correoDecisionEmpresa({
    idioma,
    email: EMAIL,
    nombre: "Café Bonito",
    tipoNegocio: "OTRA_COSA",
    empresaId: "emp1",
    decision: "VERIFICADA",
    regaloCreditos: 90,
    appUrl: APP,
  }),
  "empresa (rechazada)": correoDecisionEmpresa({
    idioma,
    email: EMAIL,
    nombre: "Café Bonito",
    tipoNegocio: "FISICO",
    empresaId: "emp1",
    decision: "RECHAZADA",
    motivo: "WEB_NO_VALIDA",
    appUrl: APP,
  }),
  "reto (aprobado)": correoDecisionReto({
    idioma,
    email: EMAIL,
    titulo: "Salto de comba",
    decision: "APROBADA",
    appUrl: APP,
  }),
  "reto (rechazado)": correoDecisionReto({
    idioma,
    email: EMAIL,
    titulo: "Salto de comba",
    decision: "RECHAZADA",
    motivo: "FECHAS_NO_VIABLES",
    appUrl: APP,
  }),
  "reto (caducado)": correoPropuestaCaducada({
    idioma,
    email: EMAIL,
    titulo: "Salto de comba",
    appUrl: APP,
  }),
  "campaña (retirada)": correoPublicidadEmpresa(
    idioma,
    CAMPANA,
    correoDeRetirada("ENGANOSA", true),
  ),
  "campaña (vuelve hoy)": correoPublicidadEmpresa(
    idioma,
    CAMPANA,
    correoDeAbsolucion({ tipo: "REANUDADA", inicio: HOY, dias: 3 }, HOY),
  ),
  "campaña (vuelve mañana)": correoPublicidadEmpresa(
    idioma,
    CAMPANA,
    correoDeAbsolucion({ tipo: "REANUDADA", inicio: MANANA, dias: 1 }, HOY),
  ),
  "campaña (zona llena)": correoPublicidadEmpresa(
    idioma,
    CAMPANA,
    correoDeAbsolucion({ tipo: "ZONA_LLENA", primeraLibre: MANANA }, HOY),
  ),
  "campaña (sin saldo)": correoPublicidadEmpresa(idioma, CAMPANA, correoSinSaldo(3, 1)),
});

/** Los enlaces A NUESTRO SITIO de un correo (en el texto y en el HTML). */
const enlaces = (c: Correo) =>
  [
    ...`${c.mensaje.text}\n${c.mensaje.html ?? ""}`.matchAll(/https:\/\/plataforma\.test[^\s"<]*/g),
  ].map((m) => m[0]);

const ES = correos("es");

describe.each(["en", "de"] as const)("en «%s»", (idioma) => {
  const t = textosCorreo(idioma, "correos");
  const CASOS = correos(idioma);

  it.each(Object.keys(CASOS))("%s: su idioma, su pie y sus enlaces", (caso) => {
    const c = CASOS[caso]!;
    const es = ES[caso]!;
    expect(c.idioma).toBe(idioma);
    expect(c.mensaje.html).toContain(`<html lang="${idioma}">`);
    // Ni el asunto ni el cuerpo son los del castellano, y no queda ningún hueco sin rellenar.
    expect(c.mensaje.subject).not.toBe(es.mensaje.subject);
    for (const linea of es.mensaje.text.split("\n").filter((l) => l && !l.startsWith("http"))) {
      expect(c.mensaje.text, `queda una línea en castellano: «${linea}»`).not.toContain(linea);
    }
    expect(`${c.mensaje.subject}\n${c.mensaje.text}\n${c.mensaje.html}`).not.toMatch(/\{[a-z]/i);
    // El pie común, también en su idioma.
    expect(c.mensaje.html).toContain(t("pieLema"));
    expect(c.mensaje.html).not.toContain("Si el boton no funciona");
    // TODOS los enlaces, con su prefijo.
    const todos = enlaces(c);
    expect(todos.length, "un correo sin enlaces no prueba nada").toBeGreaterThan(0);
    for (const e of todos) expect(e.startsWith(`${APP}/${idioma}/`), e).toBe(true);
  });
});

describe("en castellano", () => {
  it.each(Object.keys(ES))("%s: ningún enlace lleva /es/ (ni otro prefijo)", (caso) => {
    const todos = enlaces(ES[caso]!);
    expect(todos.length).toBeGreaterThan(0);
    for (const e of todos) expect(e, e).not.toMatch(/^https:\/\/plataforma\.test\/(es|en|de)\//);
    expect(ES[caso]!.mensaje.html).toContain('<html lang="es">');
  });
});

describe("lo que entra en el HTML se escapa", () => {
  const MALOS = ["<script>alert(1)</script>", '"><img src=x onerror=alert(1)>'];
  it.each(MALOS)("un nombre, un título y una dirección con %s salen como texto", (malo) => {
    const html = [
      correoDecisionEmpresa({
        idioma: "de",
        email: EMAIL,
        nombre: malo,
        tipoNegocio: "FISICO",
        empresaId: "emp1",
        decision: "VERIFICADA",
        appUrl: APP,
      }),
      correoDecisionReto({
        idioma: "en",
        email: EMAIL,
        titulo: malo,
        decision: "APROBADA",
        appUrl: APP,
      }),
      correoPublicidadEmpresa("es", { ...CAMPANA, nombre: malo }, correoDeRetirada("OTRO", false)),
      correoAviso(APP, EMAIL, `${malo}@x.test`, "de"),
    ].map((c) => c.mensaje.html ?? "");
    for (const h of html) {
      expect(h).not.toContain("<script");
      expect(h).not.toContain("<img");
      expect(h).toMatch(/&lt;(script|img)/);
    }
  });
});

// ── el destinatario decide, con la BD de verdad ───────────────────────────────────────────────────

let prisma: PrismaClient;
beforeAll(() => {
  prisma = createTestPrisma();
  H.prisma = prisma;
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb(prisma);
});

const PASS = contrasenaFalsa("correos-idioma-larga");
const NACIMIENTO = new Date("1990-05-05T00:00:00.000Z");

/** Los correos encolados, como los enviará el worker. */
const encolados = async () =>
  (await prisma.job.findMany({ where: { type: "SEND_EMAIL" }, orderBy: { createdAt: "asc" } })).map(
    (j) => j.payload as { to: string; subject: string; text: string; html?: string },
  );

async function cuentaEn(email: string, idioma: Idioma | null): Promise<string> {
  const id = await crearUsuario(prisma);
  await prisma.user.update({ where: { id }, data: { email, idioma } });
  return id;
}

describe("decide el destinatario, leído de su fila", () => {
  it("un registro con un correo que ya existe: el aviso va en el idioma de la cuenta, no en el de quien pide", async () => {
    await cuentaEn("ya@existe.test", "de");
    await registerUser(prisma, {
      email: "ya@existe.test",
      password: PASS,
      birthDate: NACIMIENTO,
      terminosAceptadosEn: HOY,
      appUrl: APP,
      idiomaElegido: "en",
      idiomaDeLaPagina: "en",
    });
    const [c, ...resto] = await encolados();
    expect(resto).toEqual([]);
    expect(c!.subject).toBe(textosCorreo("de", "correos")("existente_asunto"));
    expect(c!.html).toContain('<html lang="de">');
    expect(c!.text).toContain(`${APP}/de/recuperar`);
    // La cuenta que ya existía no cambia de idioma por un intento de registro.
    expect((await prisma.user.findUnique({ where: { email: "ya@existe.test" } }))?.idioma).toBe(
      "de",
    );
  });

  it("el desbloqueo va en el idioma de la cuenta bloqueada", async () => {
    await cuentaEn("bloqueada@test.test", "de");
    await requestAccountUnlockEmail(prisma, {
      email: "bloqueada@test.test",
      appUrl: APP,
      unlockAcctKey: "unlock:acct:p7",
      unlockIpKey: "unlock:ip:p7",
    });
    const [c] = await encolados();
    expect(c!.subject).toBe(textosCorreo("de", "correos")("desbloqueo_asunto"));
    expect(c!.text).toMatch(/https:\/\/plataforma\.test\/de\/unlock\?token=/);
  });

  it("una cuenta sin idioma guardado recibe castellano, sin prefijo", async () => {
    await cuentaEn("sin@idioma.test", null);
    await requestAccountUnlockEmail(prisma, {
      email: "sin@idioma.test",
      appUrl: APP,
      unlockAcctKey: "unlock:acct:p7b",
      unlockIpKey: "unlock:ip:p7b",
    });
    const [c] = await encolados();
    expect(c!.subject).toBe(textosCorreo("es", "correos")("desbloqueo_asunto"));
    expect(c!.text).toMatch(/https:\/\/plataforma\.test\/unlock\?token=/);
  });

  it("el cambio de correo: los dos correos en el idioma de quien lo cambia", async () => {
    const id = await cuentaEn("vieja@test.test", "en");
    await solicitarCambioEmail(prisma, { userId: id, nuevoEmail: "nueva@test.test", appUrl: APP });
    const enviados = await encolados();
    expect(enviados.map((c) => c.to).sort()).toEqual(["nueva@test.test", "vieja@test.test"]);
    const t = textosCorreo("en", "correos");
    expect(enviados.map((c) => c.subject).sort()).toEqual(
      [t("cambio_asunto"), t("cambioAviso_asunto")].sort(),
    );
    for (const c of enviados) expect(c.html).toContain('<html lang="en">');
  });

  it("la decisión sobre una empresa, en el idioma de su dueña", async () => {
    const admin = await crearUsuario(prisma);
    await altaEmpresaDesdeCero(
      prisma,
      {
        email: "duena@empresa.test",
        password: PASS,
        terminosAceptadosEn: HOY,
        nombre: "Panadería La Espiga",
        tipoCuenta: "EMPRESA",
        tipoNegocio: "FISICO",
        paisIso: "ES",
        personaContacto: "Lucía",
        webUrl: "https://laespiga.test",
      },
      {
        adminEmail: null,
        urlPanel: `${APP}/panel/empresas`,
        appUrl: APP,
        idiomaElegido: "de",
        idiomaDeLaPagina: "en",
      },
    );
    const empresa = await prisma.empresa.findFirstOrThrow({ select: { id: true } });
    await prisma.job.deleteMany({});
    await verificarEmpresa(prisma, { empresaId: empresa.id, actorId: admin, appUrl: APP });
    const [c] = await encolados();
    expect(c!.subject).toBe(textosCorreo("de", "correos")("empresa_tituloVerificada"));
    expect(c!.text).toContain(`${APP}/de/empresa`);
  });
});

describe("al registrarse", () => {
  const registro = (email: string, idiomaElegido: Idioma | null, idiomaDeLaPagina: Idioma) =>
    registerUser(prisma, {
      email,
      password: PASS,
      birthDate: NACIMIENTO,
      terminosAceptadosEn: HOY,
      appUrl: APP,
      idiomaElegido,
      idiomaDeLaPagina,
    });
  const asuntoVerificacion = (i: Idioma) => textosCorreo(i, "correos")("verificacion_asunto");

  it("la preferencia se guarda en la cuenta y la verificación va en ella", async () => {
    await registro("nueva@test.test", "de", "en");
    expect((await prisma.user.findUnique({ where: { email: "nueva@test.test" } }))?.idioma).toBe(
      "de",
    );
    const [c] = await encolados();
    expect(c!.subject).toBe(asuntoVerificacion("de"));
    expect(c!.text).toMatch(/https:\/\/plataforma\.test\/de\/verify\?token=/);
  });

  it("sin preferencia: nada guardado, y la verificación en el idioma de la página", async () => {
    await registro("nueva@test.test", null, "en");
    expect((await prisma.user.findUnique({ where: { email: "nueva@test.test" } }))?.idioma).toBe(
      null,
    );
    const [c] = await encolados();
    expect(c!.subject).toBe(asuntoVerificacion("en"));
  });

  let ip = 0;
  const pedirRegistro = (email: string, cookie: string) =>
    registrar(
      new Request(`${APP}/api/auth/register`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": `10.7.0.${(ip += 1)}`,
          cookie,
        },
        body: JSON.stringify({
          email,
          password: PASS,
          birthDate: "1990-05-05",
          aceptaTerminos: true,
        }),
      }),
    );

  it("por la ruta: la cookie de preferencia (validada) manda sobre la de la página", async () => {
    const r = await pedirRegistro("ruta@test.test", "df-idioma=en; df-idioma-pref=de");
    expect(r.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { email: "ruta@test.test" } }))?.idioma).toBe(
      "de",
    );
    expect((await encolados())[0]!.subject).toBe(asuntoVerificacion("de"));
  });

  it("por la ruta: una preferencia fuera del catálogo no se guarda; va la de la página", async () => {
    const r = await pedirRegistro("rara@test.test", "df-idioma=en; df-idioma-pref=zz");
    expect(r.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { email: "rara@test.test" } }))?.idioma).toBe(
      null,
    );
    expect((await encolados())[0]!.subject).toBe(asuntoVerificacion("en"));
  });

  it("por la ruta, sin cookies: castellano", async () => {
    await pedirRegistro("sola@test.test", "");
    expect((await encolados())[0]!.subject).toBe(asuntoVerificacion("es"));
  });
});

// ── los correos al equipo ─────────────────────────────────────────────────────────────────────────

const RAIZ = path.join(process.cwd(), "src");
function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "generated" ? [] : ficheros(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const rel = (p: string) => path.relative(process.cwd(), p).replaceAll("\\", "/");
const FUENTES = ficheros(RAIZ).map((p) => ({ f: rel(p), s: readFileSync(p, "utf8") }));

/** El texto de los argumentos de cada llamada a `nombre(`, con los paréntesis equilibrados. */
function llamadas(s: string, nombre: string): string[] {
  const res: string[] = [];
  for (let i = s.indexOf(`${nombre}(`); i !== -1; i = s.indexOf(`${nombre}(`, i + 1)) {
    if (/[\w.]/.test(s[i - 1] ?? "")) continue; // `x.correoAlEquipo(` o `otroNombre(`
    let prof = 0;
    let j = i + nombre.length;
    for (; j < s.length; j++) {
      if (s[j] === "(") prof++;
      else if (s[j] === ")" && --prof === 0) break;
    }
    res.push(s.slice(i + nombre.length + 1, j));
  }
  return res;
}

/** Dónde se escribe al EQUIPO, con su porqué. Uno nuevo entra aquí a propósito. */
const CORREOS_AL_EQUIPO: Record<string, string> = {
  "src/server/services/denuncias.ts": "una campaña pausada por denuncias",
  "src/server/services/empresas.ts": "una empresa nueva espera revisión",
  "src/server/services/retos-empresa.ts": "una propuesta de reto nueva",
  "src/server/services/resumen-admin.ts": "el resumen diario",
  // PBK: el fallo de una copia o de una prueba, y el «hombre muerto» (encolados, no directos).
  "src/server/copias/avisos.ts": "las copias de la base de datos fallan o faltan",
  // PRC: un saldo que no cuadra con su ledger (uno por incidente, encolado).
  "src/server/services/reconciliacion-saldos.ts": "un descuadre de saldo confirmado",
};
/** Lo único que manda correo SIN la cola: el propio envío del job y los avisos con histéresis al equipo. */
const ENVIO_DIRECTO = ["src/server/jobs/registry.ts", "src/server/jobs/aviso-histeresis.ts"];

describe("los correos al equipo, en castellano", () => {
  it("`correoAlEquipo` fija el idioma del equipo", () => {
    expect(correoAlEquipo({ to: "admin@x.test", subject: "s", text: "t" }).idioma).toBe("es");
  });

  it("solo se usa donde está declarado, y su HTML se pinta en IDIOMA_DEL_EQUIPO", () => {
    const usos = FUENTES.filter(
      ({ f, s }) => f !== "src/server/email/correo.ts" && llamadas(s, "correoAlEquipo").length > 0,
    );
    expect(usos.map((u) => u.f).sort()).toEqual(Object.keys(CORREOS_AL_EQUIPO).sort());
    for (const { f, s } of usos) {
      for (const arg of llamadas(s, "correoAlEquipo")) {
        for (const html of llamadas(arg, "renderCorreoHtml")) {
          expect(
            html.trim().replace(/,\s*$/, ""),
            `${f}: un correo al equipo en otro idioma`,
          ).toMatch(/,\s*IDIOMA_DEL_EQUIPO$/);
        }
      }
    }
  });

  it("nadie más manda correo sin pasar por la cola (y por su idioma)", () => {
    const directos = FUENTES.filter(({ s }) => /\b(adapter|emailAdapter)\.send\(/.test(s)).map(
      (u) => u.f,
    );
    expect(directos.sort()).toEqual([...ENVIO_DIRECTO].sort());
  });
});

// ── sin idioma no compila ─────────────────────────────────────────────────────────────────────────

/** Nunca se ejecuta: lo que mira es `tsc` (si alguna de estas compilara, el `@ts-expect-error` sobra y es rojo). */
export function noCompila(db: PrismaClient): void {
  // @ts-expect-error — un mensaje suelto no es un `CorreoListo`: falta decidir su idioma.
  void enqueueEmail(db, { to: EMAIL, subject: "s", text: "t" });
  // @ts-expect-error — el constructor de un correo a una persona exige su idioma.
  void buildVerificationEmail(APP, EMAIL, TOK);
  // @ts-expect-error — y la decisión sobre una empresa, también.
  void correoDecisionEmpresa({
    email: EMAIL,
    nombre: "n",
    tipoNegocio: "FISICO",
    empresaId: "e",
    decision: "VERIFICADA",
    appUrl: APP,
  });
}
