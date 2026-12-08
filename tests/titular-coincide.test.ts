/**
 * EL TITULAR CONTRA EL NOMBRE VERIFICADO (PV4 · A) — la batería del encargo, entera, y la del análisis.
 *
 * Para romperlo: quitar la excepción de las partículas en `sinParticulas` (rojo «Thi Le» y «Minh Do»);
 * dejar de exigir el primer apellido (rojo «Ana Pérez García / Ana García»); dejar de mirar lo que sobra
 * en el titular (rojo «Ana Pérez Gómez» y «y Luis Gómez»); quitar el plegado ue/ae/oe (rojo «Mueller»).
 */
import { describe, expect, it } from "vitest";

import {
  coincideTitular,
  leerNombreVerificado,
  normalizarNombre,
  serializarNombreVerificado,
} from "@/lib/titular-coincide";

const COINCIDEN: Array<[nombre: string, apellidos: string, titular: string]> = [
  // La batería del encargo.
  ["José María", "García López", "JOSE MARIA GARCIA LOPEZ"],
  ["José María", "García López", "García López, José María"],
  ["José María", "García López", "José García"],
  ["Jean-Luc", "Dupont", "Jean Luc Dupont"],
  ["María", "de la Cruz Fernández", "Maria Cruz Fernandez"],
  ["Hans", "Müller", "Hans Mueller"],
  ["Thi", "Le", "THI LE"],
  ["Minh", "Do", "Do Minh"],
  // Más, del mismo análisis.
  ["José María", "García López", "jose maria garcia lopez"],
  ["José María", "García López", "García, José"],
  ["Jean-Luc", "Dupont", "JEAN-LUC DUPONT"],
  ["María", "de la Cruz Fernández", "María de la Cruz Fernández"],
  ["Hans", "Müller", "HANS MÜLLER"],
  ["Ludwig", "van Beethoven", "Ludwig Beethoven"],
  ["Ludwig", "van Beethoven", "Ludwig van Beethoven"],
  ["Anh", "Van", "Anh Van"],
  ["Sean", "O'Brien", "Sean O Brien"],
  ["Sean", "O'Brien", "SEAN O'BRIEN"],
  ["Søren", "Kierkegaard", "Soren Kierkegaard"],
  ["Łukasz", "Nowak", "Lukasz Nowak"],
  ["Jürgen", "Groß", "Juergen Gross"],
  ["François", "Lefèvre", "Francois Lefevre"],
  ["José", "Ortega y Gasset", "José Ortega Gasset"],
  ["Ana", "Pérez", "  ana   PÉREZ  "],
  ["Ana", "Pérez", "Pérez Ana"],
];

const A_REVISION: Array<[nombre: string, apellidos: string, titular: string]> = [
  // La batería del encargo.
  ["Ana", "Pérez García", "Ana García"],
  ["Ana", "Pérez", "Juan Pérez"],
  ["Ana", "Pérez", "Ana"],
  ["Ana", "Pérez", "A. Pérez"],
  ["Ana", "Pérez", "Ana Pérez y Luis Gómez"],
  ["Ana", "Pérez", "Pérez Servicios SL"],
  ["Ana", "Pérez", "Ana Pérez Gómez"],
  ["王", "小明", "Wang Xiaoming"],
  // Más.
  ["Wang", "Xiaoming", "王 小明"],
  ["Иван", "Петров", "Ivan Petrov"],
  ["Ana", "Pérez", ""],
  ["Ana", "Pérez", "   "],
  ["", "Pérez", "Ana Pérez"],
  ["Ana", "", "Ana Pérez"],
  ["Ana", "Pérez", "Pérez"],
  ["Ana", "Pérez", "Ana Pérez SL"],
  ["Ana", "Pérez", "Ana Perea"],
  ["Thi", "Le", "Thi"],
  ["Minh", "Do", "Minh"],
];

describe("coincideTitular: la batería", () => {
  it.each(COINCIDEN)("%s %s / %s → COINCIDE", (nombre, apellidos, titular) => {
    expect(coincideTitular({ nombre, apellidos }, titular)).toBe("COINCIDE");
  });

  it.each(A_REVISION)("%s %s / %s → REVISION", (nombre, apellidos, titular) => {
    expect(coincideTitular({ nombre, apellidos }, titular)).toBe("REVISION");
  });
});

describe("la normalización, igual en los dos lados", () => {
  it("sin acentos, minúsculas, ß→ss, ue≡u, signos fuera y espacios colapsados", () => {
    expect(normalizarNombre("  José-María  O'Brien, Groß.  ")).toEqual([
      "jose",
      "maria",
      "o",
      "brien",
      "gross",
    ]);
    expect(normalizarNombre("Müller")).toEqual(normalizarNombre("Mueller"));
    expect(normalizarNombre("Maeve")).toEqual(normalizarNombre("Mäve"));
  });

  it("otro alfabeto → null (a revisión)", () => {
    expect(normalizarNombre("王 小明")).toBeNull();
    expect(normalizarNombre("Иван")).toBeNull();
    expect(normalizarNombre("Ana")).toEqual(["ana"]);
  });
});

describe("cómo se guarda el nombre verificado", () => {
  it("nombre y apellidos POR SEPARADO, y vuelven igual", () => {
    const n = { nombre: "Thi", apellidos: "Le" };
    expect(leerNombreVerificado(serializarNombreVerificado(n))).toEqual(n);
  });

  it("el formato de antes de la PV4 (concatenado) no se puede partir: null → revisión", () => {
    expect(leerNombreVerificado("José María García López")).toBeNull();
    expect(leerNombreVerificado('{"nombre":"Ana"}')).toBeNull();
    expect(leerNombreVerificado("null")).toBeNull();
  });
});
