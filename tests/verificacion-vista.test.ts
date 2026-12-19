/**
 * QUÉ ENSEÑAN LAS PANTALLAS DE LA VERIFICACIÓN (PV3), PURO: `src/lib/verificacion-vista.ts`.
 *
 *  1. /verificacion: una vista por estado, en el orden decidido (menor > verificado > no disponible >
 *     en revisión > sin intentos > rechazada > sin terminar > previa).
 *  2. La vuelta NO se cree la URL: una fila sin decidir (o aprobada sin aplicar) es «comprobando»,
 *     nunca «listo»; «listo» solo con `habilitado` del servidor. Y el sondeo para en cuanto hay algo.
 *  3. `siguiente`: `//evil.example`, `/\t/evil` o una URL completa ni van en el enlace ni se usan al
 *     continuar (se va al inicio).
 *
 * Para romperlo: que la vuelta pase a «listo» con `estado: "APROBADA"` (rojo 2); quitar
 * `esRutaLocalSegura` de `enlaceVerificacion` o de `destinoAlContinuar` (rojo 3).
 */
import { describe, expect, it } from "vitest";

import {
  destinoAlContinuar,
  entradaIdentidad,
  enlaceVerificacion,
  vistaConBotonEmpezar,
  vistaDeVerificacion,
  vistaDeVuelta,
  vueltaSigueComprobando,
  type EstadoVerificacionPersona,
} from "../src/lib/verificacion-vista";

const base: EstadoVerificacionPersona = {
  estado: null,
  intentosRestantes: 3,
  habilitado: false,
  menor: false,
  duplicada: false,
  disponible: true,
  puerta: null,
  siguiente: null,
};
const e = (d: Partial<EstadoVerificacionPersona>) => ({ ...base, ...d });

describe("/verificacion: una vista por estado", () => {
  it.each([
    ["nunca empezó", e({}), "previa"],
    // PQA-2 (hallazgo 27): una sesión a medias ya no es la «previa» (que callaba que la hay).
    ["en curso", e({ estado: "EN_CURSO" }), "enCurso"],
    ["creada, sin abrir aún", e({ estado: "CREADA" }), "enCurso"],
    [
      "en curso, sin intentos (el servidor no deja abrirla)",
      e({ estado: "EN_CURSO", intentosRestantes: 0 }),
      "sinIntentos",
    ],
    ["verificado", e({ estado: "APROBADA", habilitado: true }), "yaVerificado"],
    ["rechazada con intentos", e({ estado: "RECHAZADA", intentosRestantes: 2 }), "rechazada"],
    ["documento caducado", e({ estado: "DOCUMENTO_CADUCADO" }), "rechazada"],
    ["sin intentos", e({ estado: "RECHAZADA", intentosRestantes: 0 }), "sinIntentos"],
    ["en revisión", e({ estado: "EN_REVISION" }), "enRevision"],
    ["reenviada", e({ estado: "REENVIADA" }), "enRevision"],
    ["caducada", e({ estado: "CADUCADA" }), "noTerminaste"],
    ["abandonada", e({ estado: "ABANDONADA" }), "noTerminaste"],
    ["menor", e({ menor: true, estado: "APROBADA" }), "menor"],
    ["no disponible", e({ disponible: false }), "noDisponible"],
    // PDC: el documento ya está en otra cuenta viva; gana a «sin intentos» (es lo que hay que saber).
    ["documento en otra cuenta", e({ duplicada: true, estado: "APROBADA" }), "duplicada"],
    [
      "documento en otra cuenta, sin intentos",
      e({ duplicada: true, intentosRestantes: 0 }),
      "duplicada",
    ],
  ] as const)("%s → %s", (_, estado, vista) => {
    expect(vistaDeVerificacion(estado)).toBe(vista);
  });

  it("el orden: menor gana a todo; en revisión, a sin intentos; verificado, a no disponible", () => {
    expect(vistaDeVerificacion(e({ menor: true, habilitado: true }))).toBe("menor");
    expect(vistaDeVerificacion(e({ estado: "EN_REVISION", intentosRestantes: 0 }))).toBe(
      "enRevision",
    );
    expect(vistaDeVerificacion(e({ habilitado: true, disponible: false }))).toBe("yaVerificado");
  });

  it("el botón de empezar solo en previa, a medias (continuar), rechazada y sin terminar", () => {
    const con = ["previa", "enCurso", "rechazada", "noTerminaste"];
    for (const v of [
      "previa",
      "enCurso",
      "yaVerificado",
      "rechazada",
      "sinIntentos",
      "enRevision",
      "noTerminaste",
      "menor",
      "noDisponible",
    ] as const) {
      expect(vistaConBotonEmpezar(v)).toBe(con.includes(v));
    }
  });

  it("PDC: «duplicada» lleva el botón solo con intentos (si la otra cuenta se borró, se habilita)", () => {
    expect(vistaConBotonEmpezar("duplicada", 1)).toBe(true);
    expect(vistaConBotonEmpezar("duplicada", 0)).toBe(false);
    // menor gana; habilitado también (una aprobación nueva con su documento quita el bloqueo).
    expect(vistaDeVerificacion(e({ duplicada: true, menor: true }))).toBe("menor");
  });
});

describe("la vuelta no se cree la URL", () => {
  it("una fila sin decidir es «comprobando», también si Didit dijo Approved en la URL", () => {
    // La página ni recibe la URL; lo que cuenta es el servidor. Aprobada pero SIN aplicar todavía
    // (habilitado: false) sigue siendo «comprobando».
    for (const estado of [null, "CREADA", "EN_CURSO", "APROBADA"] as const) {
      const v = vistaDeVuelta(e({ estado }));
      expect(v).toBe("comprobando");
      expect(vueltaSigueComprobando(v)).toBe(true);
    }
  });

  it("«listo» solo con habilitado del servidor; lo decidido para el sondeo", () => {
    expect(vistaDeVuelta(e({ estado: "APROBADA", habilitado: true }))).toBe("listo");
    expect(vistaDeVuelta(e({ estado: "RECHAZADA", intentosRestantes: 1 }))).toBe("rechazada");
    expect(vistaDeVuelta(e({ estado: "RECHAZADA", intentosRestantes: 0 }))).toBe("sinIntentos");
    expect(vistaDeVuelta(e({ estado: "EN_REVISION" }))).toBe("enRevision");
    expect(vistaDeVuelta(e({ menor: true }))).toBe("menor");
    expect(vistaDeVuelta(e({ duplicada: true, estado: "APROBADA" }))).toBe("duplicada");
    for (const v of [
      "listo",
      "rechazada",
      "sinIntentos",
      "enRevision",
      "menor",
      "duplicada",
    ] as const) {
      expect(vueltaSigueComprobando(v)).toBe(false);
    }
  });
});

describe("`siguiente`: solo una ruta local segura", () => {
  it("una ruta local va en el enlace (codificada) y es el destino al continuar", () => {
    expect(enlaceVerificacion("/retos/abc123")).toBe("/verificacion?siguiente=%2Fretos%2Fabc123");
    expect(destinoAlContinuar("/retos/abc123")).toBe("/retos/abc123");
  });

  it.each(["//evil.example", "/\t/evil", "/\\evil", "https://evil.example/x", "", null, undefined])(
    "%j → ni en el enlace ni al continuar",
    (malo) => {
      expect(enlaceVerificacion(malo)).toBe("/verificacion");
      expect(destinoAlContinuar(malo)).toBe("/");
    },
  );
});

describe("la entrada fija (Editar perfil, monedero)", () => {
  it("PDC: con el documento en otra cuenta viva → DUPLICADA (y MENOR sigue ganando)", () => {
    const fila = {
      identidadAprobadaId: null,
      identidadAprobadaEntorno: null,
      identidadMenorEn: null,
      identidadDuplicadaEn: new Date(),
    };
    const config = { exigida: true, disponible: true, entorno: "live" as const };
    expect(entradaIdentidad(fila, config)).toBe("DUPLICADA");
    expect(entradaIdentidad({ ...fila, identidadMenorEn: new Date() }, config)).toBe("MENOR");
    expect(entradaIdentidad(fila, { ...config, exigida: false })).toBe("NADA");
  });
});
