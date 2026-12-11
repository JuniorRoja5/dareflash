/**
 * EL RECUENTO DEL VOLCADO (PBK), contra volcados REALES de `mariadb-dump`: el de MariaDB 11.8 (el del
 * servidor) y el de 10.11 (el cliente de Debian 12, el que lleva la imagen), de una base de juguete con
 * los valores que pueden engañar a un contador (comillas escapadas, barras al final, paréntesis y `),(`
 * dentro de cadenas y de JSON, saltos de línea, emoji, binarios, cadenas vacías, una tabla vacía y una
 * larga partida en varios INSERT). Las cifras esperadas son las de un `COUNT(*)` en esa base.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  ContadorVolcado,
  leerRecuento,
  lineaRecuento,
  MARCA_RECUENTO,
} from "../src/lib/recuento-volcado";

const FIXTURES = ["volcado-mariadb.sql", "volcado-mariadb-10.sql"].map((f) => ({
  f,
  bytes: readFileSync(path.resolve(__dirname, "fixtures", f)),
}));
const ESPERADO = { Larga: 2500, Texto: 9, Vacia: 0, _prisma_migrations: 2 };

function contar(trozos: Iterable<Uint8Array>) {
  const c = new ContadorVolcado();
  for (const t of trozos) c.empujar(t);
  return c.resultado();
}

function* enTrozos(b: Buffer, tam: (i: number) => number): Generator<Buffer> {
  for (let i = 0, n = 0; i < b.length; n++) {
    const t = Math.max(1, tam(n));
    yield b.subarray(i, i + t);
    i += t;
  }
}

describe("el recuento de un volcado real", () => {
  for (const { f, bytes } of FIXTURES) {
    it(`${f}: cada tabla, también la vacía, con las filas de su COUNT(*)`, () => {
      const r = contar([bytes]);
      expect(r.recuento.tablas).toEqual(ESPERADO);
      expect(r.completo).toBe(true);
    });

    it(`${f}: troceado de cualquier manera (byte a byte, impares, al azar) cuenta lo mismo`, () => {
      expect(contar(enTrozos(bytes, () => 1)).recuento.tablas).toEqual(ESPERADO);
      expect(contar(enTrozos(bytes, (n) => (n % 13) + 1)).recuento.tablas).toEqual(ESPERADO);
      let semilla = 7;
      const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2 ** 31) % 4096;
      expect(contar(enTrozos(bytes, azar)).recuento.tablas).toEqual(ESPERADO);
    });

    it(`${f}: cortado a medias NO está completo (le falta «-- Dump completed»)`, () => {
      for (const corte of [0.1, 0.5, 0.95]) {
        const r = contar([bytes.subarray(0, Math.floor(bytes.length * corte))]);
        expect(r.completo, String(corte)).toBe(false);
      }
    });
  }

  it("la forma de 10.x, una sentencia por línea, también", () => {
    const sql = Buffer.from(
      "CREATE TABLE `A` (\n  `id` int\n);\n" +
        "INSERT INTO `A` VALUES (1,'a;b'),(2,'c),(d'),(3,'\\')');\n" +
        "INSERT INTO `A` VALUES (4,NULL);\n" +
        "CREATE TABLE `B` (\n  `id` int\n);\n" +
        "-- Dump completed on 2026-12-11  3:15:00\n",
    );
    expect(contar([sql])).toEqual({
      recuento: { version: 1, tablas: { A: 4, B: 0 } },
      completo: true,
    });
  });
});

describe("la línea del recuento, al final del volcado", () => {
  it("ida y vuelta, y se lee la ÚLTIMA aunque haya texto antes", () => {
    const r = { version: 1 as const, tablas: { User: 3, Job: 0 } };
    const cola = `INSERT INTO x VALUES (1);\n-- Dump completed\n${lineaRecuento(r)}`;
    expect(leerRecuento(cola)).toEqual(r);
  });

  it("sin la línea, o mal formada, es null (no un recuento vacío que lo daría todo por bueno)", () => {
    expect(leerRecuento("-- Dump completed\n")).toBeNull();
    expect(leerRecuento(`${MARCA_RECUENTO}{no es json}\n`)).toBeNull();
    expect(leerRecuento(`${MARCA_RECUENTO}{"version":1,"tablas":{"User":-1}}\n`)).toBeNull();
    expect(leerRecuento(`${MARCA_RECUENTO}{"version":2,"tablas":{}}\n`)).toBeNull();
  });
});
