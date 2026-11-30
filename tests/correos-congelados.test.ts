/**
 * LOS CORREOS A USUARIOS EN CASTELLANO, CONGELADOS ANTES DE SACARLOS AL DICCIONARIO (Fase 11 · P7).
 *
 * Cada correo que recibe una persona (o una empresa), en cada una de sus variantes, con datos fijos:
 * su asunto, su texto plano y su HTML, letra a letra. `tests/fixtures/correos-antes.json` se generó con
 * el código de ANTES de la P7 (las frases escritas en cada constructor). Después de pasar los correos al
 * diccionario y al idioma del destinatario, el castellano tiene que salir EXACTAMENTE igual.
 *
 * Para romperlo: cambiar una letra de cualquier correo en castellano (rojo con su caso).
 *
 * Regenerar el ANTES (solo se hizo una vez, antes de tocar nada):
 * `ACTUALIZAR_ANTES=1 npx vitest run tests/correos-congelados.test.ts`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { EmailMessage } from "../src/server/email/adapter";
import { buildUnlockEmail } from "../src/server/auth/account-unlock";
import { buildPasswordResetEmail } from "../src/server/auth/password-reset";
import { correoCuentaExistente } from "../src/server/services/aviso-cuenta-existente";
import { correoAviso, correoConfirmacion } from "../src/server/services/cambio-email";
import { buildVerificationEmail } from "../src/server/services/email-verification";
import { correoDecisionEmpresa } from "../src/server/services/empresas";
import {
  correoDeAbsolucion,
  correoDeRetirada,
  correoPublicidadEmpresa,
} from "../src/server/services/publicidad-moderacion";
import { correoDecisionReto, correoPropuestaCaducada } from "../src/server/services/retos-empresa";

const ANTES = path.join(process.cwd(), "tests/fixtures/correos-antes.json");
const APP = "https://plataforma.test";
const EMAIL = "ana@ejemplo.test";
/** No es un secreto: el «token» del enlace, fijo para que el correo sea comparable. */
const TOK = "abc123fijo";
const HOY = new Date("2026-12-01T00:00:00.000Z");
const MANANA = new Date("2026-12-02T00:00:00.000Z");
const CAMPANA = {
  email: EMAIL,
  nombre: "Café Bonito · Navidad",
  publicidadId: "pub1",
  appUrl: APP,
};

/** Lo que importa de un correo: todo lo que ve quien lo recibe. */
const ver = (m: EmailMessage) => ({ to: m.to, subject: m.subject, text: m.text, html: m.html });

/** Cada correo y cada variante, con datos fijos. Es lo ÚNICO que se adapta al cambiar las firmas. */
const CASOS: Record<string, () => EmailMessage> = {
  verificacion: () => buildVerificationEmail(APP, EMAIL, TOK),
  restablecer: () => buildPasswordResetEmail(APP, EMAIL, TOK),
  desbloqueo: () => buildUnlockEmail(APP, EMAIL, TOK),
  "cuenta existente (registro)": () => correoCuentaExistente("REGISTRO", EMAIL, APP),
  "cuenta existente (empresa, cuenta personal)": () =>
    correoCuentaExistente("EMPRESA", EMAIL, APP, false),
  "cuenta existente (empresa, ya es empresa)": () =>
    correoCuentaExistente("EMPRESA", EMAIL, APP, true),
  "cambio de correo (confirmación)": () => correoConfirmacion(APP, "nueva@ejemplo.test", TOK),
  "cambio de correo (aviso)": () => correoAviso(APP, EMAIL, "nueva@ejemplo.test"),
  ...Object.fromEntries(
    (
      [
        ["verificada, sin regalo", "VERIFICADA", undefined, 0, "FISICO"],
        ["verificada, regalo, negocio físico", "VERIFICADA", undefined, 90, "FISICO"],
        ["verificada, regalo, online", "VERIFICADA", undefined, 90, "ONLINE"],
        ["verificada, regalo, tipo raro", "VERIFICADA", undefined, 90, "OTRA_COSA"],
        ["rechazada, sin motivo", "RECHAZADA", undefined, 0, "FISICO"],
        ["rechazada, datos", "RECHAZADA", "DATOS_INSUFICIENTES", 0, "FISICO"],
        ["rechazada, web", "RECHAZADA", "WEB_NO_VALIDA", 0, "FISICO"],
        ["rechazada, actividad", "RECHAZADA", "ACTIVIDAD_NO_PERMITIDA", 0, "FISICO"],
      ] as const
    ).map(([nombre, decision, motivo, regaloCreditos, tipoNegocio]) => [
      `empresa (${nombre})`,
      () =>
        correoDecisionEmpresa({
          email: EMAIL,
          nombre: "Café <Bonito>",
          tipoNegocio,
          empresaId: "emp1",
          decision,
          motivo,
          regaloCreditos,
          appUrl: APP,
        }),
    ]),
  ),
  ...Object.fromEntries(
    (
      [
        ["aprobada", "APROBADA", undefined],
        ["rechazada, sin motivo", "RECHAZADA", undefined],
        ["rechazada, fechas", "RECHAZADA", "FECHAS_NO_VIABLES"],
        ["rechazada, premio", "RECHAZADA", "PREMIO_NO_ADECUADO"],
        ["rechazada, contenido", "RECHAZADA", "CONTENIDO_NO_PERMITIDO"],
      ] as const
    ).map(([nombre, decision, motivo]) => [
      `reto (${nombre})`,
      () =>
        correoDecisionReto({
          email: EMAIL,
          titulo: "Salto de comba 60 s",
          decision,
          motivo,
          appUrl: APP,
        }),
    ]),
  ),
  "reto (propuesta caducada)": () =>
    correoPropuestaCaducada({ email: EMAIL, titulo: "Salto de comba 60 s", appUrl: APP }),
  ...Object.fromEntries(
    (
      [
        "ENGANOSA",
        "CONTENIDO_NO_PERMITIDO",
        "DESTINO_PELIGROSO",
        "INCUMPLE_NORMAS",
        "OTRO",
      ] as const
    ).map((motivo) => [
      `campaña (retirada, ${motivo}, devuelto)`,
      () => correoPublicidadEmpresa(CAMPANA, correoDeRetirada(motivo, true)),
    ]),
  ),
  "campaña (retirada, sin devolver)": () =>
    correoPublicidadEmpresa(CAMPANA, correoDeRetirada("ENGANOSA", false)),
  "campaña (absuelta, vuelve hoy)": () =>
    correoPublicidadEmpresa(
      CAMPANA,
      correoDeAbsolucion({ tipo: "REANUDADA", inicio: HOY, dias: 3 }, HOY),
    ),
  "campaña (absuelta, vuelve mañana, 1 día)": () =>
    correoPublicidadEmpresa(
      CAMPANA,
      correoDeAbsolucion({ tipo: "REANUDADA", inicio: MANANA, dias: 1 }, HOY),
    ),
  "campaña (absuelta, sin días)": () =>
    correoPublicidadEmpresa(CAMPANA, correoDeAbsolucion({ tipo: "SIN_DIAS" }, HOY)),
  "campaña (absuelta, zona llena con fecha)": () =>
    correoPublicidadEmpresa(
      CAMPANA,
      correoDeAbsolucion({ tipo: "ZONA_LLENA", primeraLibre: MANANA }, HOY),
    ),
  "campaña (absuelta, zona llena sin fecha)": () =>
    correoPublicidadEmpresa(
      CAMPANA,
      correoDeAbsolucion({ tipo: "ZONA_LLENA", primeraLibre: null }, HOY),
    ),
  "campaña (absuelta, sin saldo)": () =>
    correoPublicidadEmpresa(CAMPANA, correoDeAbsolucion({ tipo: "SIN_SALDO" }, HOY)),
  "campaña (absuelta, la empresa no opera)": () =>
    correoPublicidadEmpresa(CAMPANA, correoDeAbsolucion({ tipo: "EMPRESA_NO_OPERA" }, HOY)),
};

const hoy = Object.fromEntries(Object.entries(CASOS).map(([k, c]) => [k, ver(c())]));
if (process.env.ACTUALIZAR_ANTES === "1") writeFileSync(ANTES, JSON.stringify(hoy, null, 1) + "\n");
const antes = JSON.parse(readFileSync(ANTES, "utf8")) as typeof hoy;

describe("los correos en castellano dicen lo mismo que antes, letra a letra", () => {
  it("el ANTES tiene todos los casos, y ninguno vacío", () => {
    expect(Object.keys(antes).sort()).toEqual(Object.keys(CASOS).sort());
    expect(Object.values(antes).every((c) => c.subject && c.text && c.html)).toBe(true);
  });

  it.each(Object.keys(CASOS))("%s", (caso) => {
    expect(hoy[caso]).toEqual(antes[caso]);
  });
});
