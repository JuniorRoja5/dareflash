/**
 * LOS TEXTOS DEL PUNTO 7 DE LA PQA, en los tres idiomas.
 *
 *  - El contador del panel con su plural: «1 cosa espera», «2 cosas esperan» (decía «1 cosas
 *    esperan»), y lo mismo en en/de, del mecanismo de plurales de los textos.
 *  - /recuperar: el cuerpo del aviso no repite su titular.
 *  - /borrar-cuenta sin sesión: la pantalla dice EXACTAMENTE lo que responde la API, que no revela si la
 *    cuenta existe. Si una cambia sin la otra, rojo.
 *
 * Para romperlo: quitar la forma `one` de `panelPendientes.total` (no compila) o escribirla en plural
 * (rojo), o cambiar una de las dos frases de la baja sin la otra (rojo).
 */
import { describe, expect, it } from "vitest";

import { frasesPendientes } from "@/app/panel/frases-pendientes";
import type { PendientesPanel } from "@/lib/pendientes-panel";
import { de } from "@/textos/de";
import { en } from "@/textos/en";
import { es } from "@/textos/es";
import { textosEnIdioma } from "@/textos/servidor";

const NADA: PendientesPanel = {
  empresas: 0,
  propuestas: 0,
  publicidad: 0,
  verificacionesEnRevision: 0,
  verificacionesIncidencias: 0,
  titularesPorRevisar: 0,
  metodosIlegibles: 0,
};

describe("el contador del panel, con su plural", () => {
  it("la cabecera y la sección, en el idioma del equipo", () => {
    const una = frasesPendientes("ADMIN", { ...NADA, empresas: 1 });
    expect(una.total).toBe("1 cosa espera una decisión");
    expect(una.palabra).toBe("pendiente");
    expect(una.porSeccion["/panel/empresas"]).toBe("1 pendiente en Empresas");

    const tres = frasesPendientes("ADMIN", { ...NADA, empresas: 2, propuestas: 1 });
    expect(tres.total).toBe("3 cosas esperan una decisión");
    expect(tres.palabra).toBe("pendientes");
    expect(tres.porSeccion["/panel/empresas"]).toBe("2 pendientes en Empresas");
  });

  it("y las frases existen con su plural en en y de", () => {
    const casos = [
      ["es", "1 cosa espera una decisión", "2 cosas esperan una decisión"],
      ["en", "1 item awaits a decision", "2 items await a decision"],
      ["de", "1 Sache wartet auf eine Entscheidung", "2 Sachen warten auf eine Entscheidung"],
    ] as const;
    for (const [idioma, uno, dos] of casos) {
      const t = textosEnIdioma("panelPendientes", idioma);
      expect(t("total", { n: 1 }), idioma).toBe(uno);
      expect(t("total", { n: 2 }), idioma).toBe(dos);
    }
  });
});

describe("las frases de los formularios de correo", () => {
  for (const [idioma, d] of [
    ["es", es],
    ["en", en],
    ["de", de],
  ] as const) {
    it(`${idioma}: /recuperar no repite su titular; /borrar-cuenta dice lo mismo que la API`, () => {
      expect(d.recuperar.hecho).not.toContain(d.recuperar.revisaCorreo.replace(/\.$/, ""));
      expect(d.borrarCuenta.enlaceEnviadoSiExiste).toBe(d.api.bajaEnlaceEnviado);
    });
  }
});
