/**
 * NI UN DATO DEL DOCUMENTO EN NUESTRA BASE DE DATOS (PV1, 4 dic).
 *
 * La verificación de identidad la hace Didit con el documento, la prueba de vida y la cara. Nosotros
 * guardamos SOLO si está verificado, cuándo, el resultado y el nombre (cifrado): nunca el documento, su
 * número, la fecha de nacimiento del documento, fotos ni URLs de imágenes. Este censo lo vigila por
 * NOMBRE de columna, en `User` entero y en `VerificacionIdentidad` entero:
 *
 *  1. Ninguna columna se llama como un dato del documento o una imagen. Excepciones CERRADAS, con su
 *     porqué: `User.image` (el avatar que sube la persona) y `User.birthDate` (la edad DECLARADA en el
 *     registro, que no autoriza nada: `edad-no-es-verificacion`).
 *  2. Los catálogos de la base de datos (los CHECK de la migración) dicen lo mismo que las constantes:
 *     `VALORES_ESTADO_VERIFICACION` y `VALORES_ENTORNO_DIDIT`. Una sola fuente.
 *
 *  3. (PDC, 16 dic) `DocumentoHuella` guarda la HUELLA del documento (HMAC de país + tipo + número) y
 *     NADA más: sus columnas son exactamente las acordadas. Un `numero`, `tipo` o `pais` ahí es rojo.
 *
 * Para romperlo: añadir `numeroDocumento` (o `fotoUrl`, `fechaNacimientoDocumento`…) a cualquiera de los
 * tres modelos (rojo 1, o 3 en `DocumentoHuella`); añadir un estado a la constante sin su CHECK, o al
 * revés (rojo 2).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { VALORES_ENTORNO_DIDIT, VALORES_ESTADO_VERIFICACION } from "../src/config/constants";

import { valoresDelCheck } from "./helpers/checks";

const ESQUEMA = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");

const PROHIBIDO =
  /document|dni|passport|pasaporte|numero|number|image|imagen|foto|photo|selfie|portrait|url|birth|nacimiento|dob|nationality|nacionalidad|gender|sexo|expir/i;

/** Las excepciones, cerradas y con su porqué. Una nueva se discute, no se añade. */
const EXCEPCIONES: Record<string, string> = {
  "User.image": "el avatar que sube la persona, no una foto del documento",
  "User.birthDate": "la edad DECLARADA en el registro; no autoriza nada (edad-no-es-verificacion)",
};

/** Los campos de un modelo (sin comentarios ni atributos de bloque). */
function campos(modelo: string): string[] {
  const m = new RegExp(`\\nmodel ${modelo} \\{([\\s\\S]*?)\\n\\}`).exec(ESQUEMA);
  if (!m) throw new Error(`no existe el modelo ${modelo}`);
  return m[1]!
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@"))
    .map((l) => l.split(/\s+/)[0]!);
}

describe("ni un dato del documento en el esquema", () => {
  it.each(["User", "VerificacionIdentidad", "DocumentoHuella"])(
    "%s no tiene columnas del documento ni de imágenes",
    (modelo) => {
      const fuera = campos(modelo)
        .filter((c) => PROHIBIDO.test(c))
        .map((c) => `${modelo}.${c}`)
        .filter((c) => !(c in EXCEPCIONES));
      expect(fuera, "una columna con forma de dato del documento").toEqual([]);
    },
  );

  it("el detector ve las dos excepciones (control: no mira un modelo vacío)", () => {
    const vistas = campos("User")
      .filter((c) => PROHIBIDO.test(c))
      .map((c) => `User.${c}`);
    expect(vistas.sort()).toEqual(Object.keys(EXCEPCIONES).sort());
    expect(campos("VerificacionIdentidad")).toContain("diditSessionId");
  });

  it("DocumentoHuella: solo la huella, la dueña viva, la cuenta y la verificación (PDC)", () => {
    expect(campos("DocumentoHuella").sort()).toEqual(
      ["creadaEn", "huella", "huellaViva", "id", "user", "userId", "verificacionId"].sort(),
    );
  });

  it("y las columnas que lee la puerta son exactamente las acordadas", () => {
    expect(
      campos("User")
        .filter((c) => /identidad|verificad/i.test(c))
        .sort(),
    ).toEqual(
      [
        "identidadAprobada",
        "identidadAprobadaEntorno",
        "identidadAprobadaId",
        "identidadDuplicadaEn",
        "identidadMenorEn",
        "huellasIdentidad",
        "nombreVerificadoCifrado",
        "verificacionesIdentidad",
      ].sort(),
    );
  });
});

// `valoresDelCheck` lee el CHECK EN VIGOR: la ÚLTIMA migración que lo añade (la PCK rehízo estos tres
// con `COLLATE utf8mb4_bin`). Antes cogía el primero que encontraba, que ya no es el que manda.
describe("los catálogos de la base de datos dicen lo mismo que las constantes", () => {
  it("el estado de una verificación", () => {
    expect(valoresDelCheck("VerificacionIdentidad_estado_catalogo")).toEqual([
      ...VALORES_ESTADO_VERIFICACION,
    ]);
  });

  it("el entorno de Didit, en la sesión y en la aprobación de la cuenta", () => {
    expect(valoresDelCheck("VerificacionIdentidad_entorno_catalogo")).toEqual([
      ...VALORES_ENTORNO_DIDIT,
    ]);
    expect(valoresDelCheck("User_identidadAprobadaEntorno_catalogo")).toEqual([
      ...VALORES_ENTORNO_DIDIT,
    ]);
  });
});
