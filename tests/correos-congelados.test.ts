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
import type { CorreoListo } from "../src/server/email/correo";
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
import { correoSinSaldo } from "../src/server/services/publicidad-cobro";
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

/**
 * Cada correo y cada variante, con datos fijos, EN CASTELLANO (P7: el idioma es obligatorio). Es lo
 * ÚNICO que se adapta al cambiar las firmas.
 */
const CASOS: Record<string, () => CorreoListo> = {
  verificacion: () => buildVerificationEmail(APP, EMAIL, TOK, "es"),
  restablecer: () => buildPasswordResetEmail(APP, EMAIL, TOK, "es"),
  desbloqueo: () => buildUnlockEmail(APP, EMAIL, TOK, "es"),
  "cuenta existente (registro)": () => correoCuentaExistente("es", "REGISTRO", EMAIL, APP),
  "cuenta existente (empresa, cuenta personal)": () =>
    correoCuentaExistente("es", "EMPRESA", EMAIL, APP, false),
  "cuenta existente (empresa, ya es empresa)": () =>
    correoCuentaExistente("es", "EMPRESA", EMAIL, APP, true),
  "cambio de correo (confirmación)": () => correoConfirmacion(APP, "nueva@ejemplo.test", TOK, "es"),
  "cambio de correo (aviso)": () => correoAviso(APP, EMAIL, "nueva@ejemplo.test", "es"),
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
          idioma: "es",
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
          idioma: "es",
          email: EMAIL,
          titulo: "Salto de comba 60 s",
          decision,
          motivo,
          appUrl: APP,
        }),
    ]),
  ),
  "reto (propuesta caducada)": () =>
    correoPropuestaCaducada({
      idioma: "es",
      email: EMAIL,
      titulo: "Salto de comba 60 s",
      appUrl: APP,
    }),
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
      () => correoPublicidadEmpresa("es", CAMPANA, correoDeRetirada(motivo, true)),
    ]),
  ),
  "campaña (retirada, sin devolver)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoDeRetirada("ENGANOSA", false)),
  "campaña (absuelta, vuelve hoy)": () =>
    correoPublicidadEmpresa(
      "es",
      CAMPANA,
      correoDeAbsolucion({ tipo: "REANUDADA", inicio: HOY, dias: 3 }, HOY),
    ),
  "campaña (absuelta, vuelve mañana, 1 día)": () =>
    correoPublicidadEmpresa(
      "es",
      CAMPANA,
      correoDeAbsolucion({ tipo: "REANUDADA", inicio: MANANA, dias: 1 }, HOY),
    ),
  "campaña (absuelta, sin días)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoDeAbsolucion({ tipo: "SIN_DIAS" }, HOY)),
  "campaña (absuelta, zona llena con fecha)": () =>
    correoPublicidadEmpresa(
      "es",
      CAMPANA,
      correoDeAbsolucion({ tipo: "ZONA_LLENA", primeraLibre: MANANA }, HOY),
    ),
  "campaña (absuelta, zona llena sin fecha)": () =>
    correoPublicidadEmpresa(
      "es",
      CAMPANA,
      correoDeAbsolucion({ tipo: "ZONA_LLENA", primeraLibre: null }, HOY),
    ),
  "campaña (absuelta, sin saldo)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoDeAbsolucion({ tipo: "SIN_SALDO" }, HOY)),
  "campaña (absuelta, la empresa no opera)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoDeAbsolucion({ tipo: "EMPRESA_NO_OPERA" }, HOY)),
  "campaña (sin saldo, 1 crédito, queda 1)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoSinSaldo(1, 1)),
  "campaña (sin saldo, 3 créditos, quedan 0)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoSinSaldo(3, 0)),
  "campaña (sin saldo, 12 créditos, quedan 5)": () =>
    correoPublicidadEmpresa("es", CAMPANA, correoSinSaldo(12, 5)),
};

/**
 * CAMBIOS DECLARADOS respecto al ANTES (P7), 1 de 2: en el texto plano del desbloqueo, dos frases iban
 * partidas a mano en dos líneas. Una frase es UNA clave y al traducirla el corte no caería en el mismo
 * sitio, así que ahora va cada frase en su línea. Se compara contra el ANTES con ESOS dos cortes (y
 * solo esos, letra a letra) unidos por un espacio; cualquier otra diferencia sigue siendo rojo.
 */
const CORTES_A_MANO: Record<string, string[]> = {
  desbloqueo: ["la hemos frenado\ntemporalmente", "cambia tu contrasena por\nprecaucion"],
};

const hoy = Object.fromEntries(Object.entries(CASOS).map(([k, c]) => [k, ver(c().mensaje)]));
if (process.env.ACTUALIZAR_ANTES === "1") writeFileSync(ANTES, JSON.stringify(hoy, null, 1) + "\n");
const antes = JSON.parse(readFileSync(ANTES, "utf8")) as typeof hoy;
for (const [caso, cortes] of Object.entries(CORTES_A_MANO)) {
  const c = antes[caso]!;
  for (const corte of cortes) {
    // El corte TIENE que estar en el ANTES: si no, la excepción no describe nada y sobra.
    if (!c.text.includes(corte)) throw new Error(`el corte «${corte}» no está en ${caso}`);
    c.text = c.text.replace(corte, corte.replace("\n", " "));
  }
}

/**
 * CAMBIOS DECLARADOS, 2 de 2 — LAS FALTAS CORREGIDAS (aprobadas por Junior el 30 nov): cada par es UNA
 * corrección de ortografía, en
 * el contexto mínimo que la identifica (las que existen sin tilde —«tu», «mas», «freno», «cambiara»—
 * van con lo que las rodeaba). Se aplican al ANTES en asunto, texto y HTML; todo lo demás tiene que
 * seguir idéntico. Un par que no aparece en ningún correo sobra y es rojo: la lista no puede crecer
 * con permisos que no describen nada.
 */
const CORRECCIONES_APROBADAS: readonly (readonly [string, string])[] = [
  ["boton", "botón"],
  ["confirmacion", "confirmación"],
  ["direccion", "dirección"],
  ["contrasena", "contraseña"],
  ["sesion", "sesión"],
  ["asi que", "así que"],
  ["podria", "podría"],
  ["precaucion", "precaución"],
  ["nada mas", "nada más"],
  ["se freno", "se frenó"],
  ["no cambiara", "no cambiará"],
  ["Confirmala", "Confírmala"],
  ["pedido tu", "pedido tú"],
  ["sido tu", "sido tú"],
  ["en video corto", "en vídeo corto"],
];
const CAMPOS = ["subject", "text", "html"] as const;
for (const [de, a] of CORRECCIONES_APROBADAS) {
  let vista = false;
  for (const c of Object.values(antes)) {
    for (const campo of CAMPOS) {
      const v = c[campo];
      if (v?.includes(de)) {
        vista = true;
        c[campo] = v.replaceAll(de, a);
      }
    }
  }
  if (!vista) throw new Error(`la corrección «${de}» no está en ningún correo de antes`);
}

describe("los correos en castellano dicen lo mismo que antes, letra a letra", () => {
  it("el ANTES tiene todos los casos, y ninguno vacío", () => {
    expect(Object.keys(antes).sort()).toEqual(Object.keys(CASOS).sort());
    expect(Object.values(antes).every((c) => c.subject && c.text && c.html)).toBe(true);
  });

  it.each(Object.keys(CASOS))("%s", (caso) => {
    expect(hoy[caso]).toEqual(antes[caso]);
  });
});
