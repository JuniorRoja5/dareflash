/**
 * EL INVENTARIO DE DATOS CUBRE EL ESQUEMA ENTERO (PBC).
 *
 * Cada columna de cada modelo de `prisma/schema.prisma` tiene que estar clasificada en
 * `INVENTARIO` (borra / anonimiza / conserva con su porqué / no personal), y el inventario no puede
 * nombrar una columna ni un modelo que el esquema ya no tenga. Así, añadir un dato a la base sin decidir
 * qué pasa con él cuando su dueño borra la cuenta es rojo, con el nombre de la columna.
 *
 * Las COLUMNAS se leen del esquema: los campos cuyo tipo es escalar o un enum. Una relación (su tipo es
 * otro modelo) no es una columna: la columna es su clave (`userId`).
 *
 * Para romperlo: añadir `telefono String?` a `User` en el esquema (rojo: sin clasificar); quitar
 * `bio` del inventario (rojo); dejar en el inventario una columna que no existe (rojo); poner un
 * CONSERVA con el porqué vacío (rojo).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { INVENTARIO } from "../src/server/services/baja-inventario";

const ESQUEMA = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");

const ESCALARES = new Set([
  "String",
  "Int",
  "BigInt",
  "Boolean",
  "DateTime",
  "Json",
  "Decimal",
  "Float",
  "Bytes",
]);
const ENUMS = new Set([...ESQUEMA.matchAll(/^enum (\w+) \{/gm)].map((m) => m[1]!));

/** Modelo → sus columnas, leídas del esquema. */
function columnasDelEsquema(): Map<string, string[]> {
  const fuera = new Map<string, string[]>();
  for (const m of ESQUEMA.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const cols = m[2]!
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@"))
      .map((l) => l.split(/\s+/))
      .filter(([, tipo]) => {
        const base = (tipo ?? "").replace(/[?[\]]/g, "");
        return ESCALARES.has(base) || ENUMS.has(base);
      })
      .map(([nombre]) => nombre!);
    fuera.set(m[1]!, cols);
  }
  return fuera;
}

const ESQUEMA_COLS = columnasDelEsquema();

describe("el inventario de datos", () => {
  it("el lector del esquema ve lo que hay (no está ciego)", () => {
    // Si la expresión dejara de leer, todo "cuadraría" con cero columnas.
    expect(ESQUEMA_COLS.size).toBeGreaterThan(30);
    expect(ESQUEMA_COLS.get("User")).toEqual(expect.arrayContaining(["email", "role", "bio"]));
    // Una relación no es una columna; un enum sí.
    expect(ESQUEMA_COLS.get("User")).not.toContain("sessions");
    expect(ESQUEMA_COLS.get("Submission")).toContain("retiradaMotivo");
  });

  it("cada modelo del esquema está en el inventario, y al revés", () => {
    expect(Object.keys(INVENTARIO).sort()).toEqual([...ESQUEMA_COLS.keys()].sort());
  });

  it("cada columna del esquema está clasificada (y ninguna clasificada ha desaparecido)", () => {
    const sinClasificar: string[] = [];
    const sobran: string[] = [];
    for (const [modelo, cols] of ESQUEMA_COLS) {
      const inv = INVENTARIO[modelo]?.columnas ?? {};
      for (const c of cols) if (!(c in inv)) sinClasificar.push(`${modelo}.${c}`);
      for (const c of Object.keys(inv)) if (!cols.includes(c)) sobran.push(`${modelo}.${c}`);
    }
    expect(sinClasificar, "columnas sin decidir qué pasa con ellas al borrar la cuenta").toEqual(
      [],
    );
    expect(sobran, "columnas del inventario que el esquema ya no tiene").toEqual([]);
  });

  it("PDC: las retiradas pierden destino y titular; las huellas se conservan", () => {
    // El destino y el titular de un cobro viven los dos dentro de `datosPago` (cifrado).
    expect(INVENTARIO.Withdrawal!.columnas.datosPago!.trato).toBe("BORRA");
    expect(INVENTARIO.Withdrawal!.columnas.pista!.trato).toBe("CONSERVA");
    expect(INVENTARIO.Withdrawal!.columnas.amountCents!.trato).toBe("NO_PERSONAL");
    // La del IBAN sigue bloqueando hasta que el equipo la desligue; la del documento, como antifraude.
    expect(INVENTARIO.IbanHuella!.columnas.huella!.trato).toBe("CONSERVA");
    expect(INVENTARIO.DocumentoHuella!.columnas.huella!.trato).toBe("CONSERVA");
    expect(INVENTARIO.DocumentoHuella!.columnas.huellaViva!.trato).toBe("ANONIMIZA");
  });

  it("cada CONSERVA dice por qué, y cada BORRA/ANONIMIZA dice cómo", () => {
    const mudos: string[] = [];
    for (const [modelo, t] of Object.entries(INVENTARIO)) {
      if (t.filas.trim().length < 10) mudos.push(`${modelo} (filas)`);
      for (const [c, x] of Object.entries(t.columnas)) {
        // Conservar un dato personal exige un porqué de verdad; el cómo de un borrado puede ser «NULL».
        if (x.trato === "CONSERVA" && x.porque.trim().length < 20) mudos.push(`${modelo}.${c}`);
        if ((x.trato === "BORRA" || x.trato === "ANONIMIZA") && x.como.trim() === "") {
          mudos.push(`${modelo}.${c}`);
        }
      }
    }
    expect(mudos).toEqual([]);
  });
});
