/**
 * TEST ESTRUCTURAL: toda migración nueva se puede VOLVER A LANZAR sin error.
 *
 * MariaDB no deshace el DDL a medias: cada `CREATE`/`ALTER` se confirma solo. Una migración que se
 * corta a la mitad (un error en la sentencia 3 de 5, un despliegue interrumpido) deja las dos primeras
 * hechas, y Prisma la marca fallida. La forma de terminarla es volver a lanzarla entera; si su primera
 * sentencia es un `CREATE TABLE` sin `IF NOT EXISTS`, esa segunda pasada muere en la línea 1 y la
 * salida pasa a ser tocar la base de datos a mano en producción. Ya se escaparon dos así:
 * `auditoria_panel` se arregló a tiempo y `cobro_wise` está aplicada tal cual (no se tocan migraciones
 * aplicadas: el checksum descuadraría en producción). Por eso la regla vale para las migraciones con
 * fecha POSTERIOR a `20261216021608` (`cobro_wise`), y las anteriores se quedan como están.
 *
 * Qué exige, sentencia a sentencia (sin comentarios y sin el contenido de las cadenas):
 *  - `CREATE TABLE`, `CREATE [UNIQUE] INDEX`, `ADD COLUMN` (también `ADD` a secas seguido de una
 *    columna) y `ADD [UNIQUE] INDEX|KEY` → con `IF NOT EXISTS`;
 *  - `DROP TABLE`, `DROP INDEX|KEY`, `DROP COLUMN`, `DROP CONSTRAINT|CHECK`, `DROP FOREIGN KEY` → con
 *    `IF EXISTS`;
 *  - `ADD CONSTRAINT` (CHECK o FOREIGN KEY) → con `IF NOT EXISTS`, o con un `DROP … IF EXISTS` del
 *    MISMO nombre antes en el fichero. Un CHECK o una FK sin nombre no se puede quitar antes: tiene
 *    que llevar `IF NOT EXISTS`.
 * Un `CONSTRAINT … CHECK` DENTRO de un `CREATE TABLE IF NOT EXISTS` no es un `ADD`: va con la tabla.
 *
 * El fallo dice fichero y línea.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "prisma", "migrations");
/** La última migración que se queda como está (ya aplicada en producción sin la regla). */
const ULTIMA_SIN_REGLA = "20261216021608";

/** Sustituye comentarios y contenido de cadenas por espacios, conservando saltos de línea y posiciones. */
function enmascarar(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const sig = sql[i + 1];
    if (c === "-" && sig === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (c === "#") {
      while (i < sql.length && sql[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (c === "/" && sig === "*") {
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        out += sql[i] === "\n" ? "\n" : " ";
        i++;
      }
      out += "  ";
      i += 2;
    } else if (c === "'" || c === '"') {
      out += c;
      i++;
      while (i < sql.length && sql[i] !== c) {
        if (sql[i] === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        out += sql[i] === "\n" ? "\n" : " ";
        i++;
      }
      out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const ID = String.raw`(?:\x60[^\x60]+\x60|\w+)`;
const sinComillas = (s: string) => s.replace(/\x60/g, "");

interface Fallo {
  linea: number;
  motivo: string;
}

/** Devuelve las sentencias que no se pueden repetir, con su línea (1-based). */
function noRepetibles(sql: string): Fallo[] {
  const t = enmascarar(sql);
  const fallos: Fallo[] = [];
  const lineaDe = (pos: number) => t.slice(0, pos).split("\n").length;
  const caer = (pos: number, motivo: string) => fallos.push({ linea: lineaDe(pos), motivo });

  // Sentencias por `;`, con su posición de inicio.
  const sentencias: { texto: string; inicio: number }[] = [];
  let inicio = 0;
  for (let i = 0; i <= t.length; i++) {
    if (i === t.length || t[i] === ";") {
      sentencias.push({ texto: t.slice(inicio, i), inicio });
      inicio = i + 1;
    }
  }

  const quitadas = new Set<string>();
  for (const { texto, inicio: base } of sentencias) {
    const en = (re: RegExp, motivo: string, bien: (m: RegExpExecArray) => boolean) => {
      for (const m of texto.matchAll(new RegExp(re.source, "gi"))) {
        if (!bien(m)) caer(base + m.index!, motivo);
      }
    };

    const esCreateTable = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?TABLE\b/i.test(texto);

    en(
      /\bCREATE\s+(?:TEMPORARY\s+)?TABLE\s+(IF\s+NOT\s+EXISTS\b)?/,
      "CREATE TABLE sin IF NOT EXISTS",
      (m) => !!m[1],
    );
    en(
      /\bCREATE\s+(?:UNIQUE\s+|FULLTEXT\s+|SPATIAL\s+)?INDEX\s+(IF\s+NOT\s+EXISTS\b)?/,
      "CREATE INDEX sin IF NOT EXISTS",
      (m) => !!m[1],
    );
    if (!esCreateTable) {
      en(/\bADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\b)?/, "ADD COLUMN sin IF NOT EXISTS", (m) => !!m[1]);
      en(
        new RegExp(String.raw`\bADD\s+(?=\x60)`),
        "ADD de una columna sin COLUMN IF NOT EXISTS",
        () => false,
      );
      en(
        /\bADD\s+(?:UNIQUE\s+|FULLTEXT\s+|SPATIAL\s+)?(?:INDEX|KEY)\s+(IF\s+NOT\s+EXISTS\b)?/,
        "ADD INDEX sin IF NOT EXISTS",
        (m) => !!m[1],
      );
    }
    en(
      /\bDROP\s+(?:TEMPORARY\s+)?TABLE\s+(IF\s+EXISTS\b)?/,
      "DROP TABLE sin IF EXISTS",
      (m) => !!m[1],
    );
    en(/\bDROP\s+(?:INDEX|KEY)\s+(IF\s+EXISTS\b)?/, "DROP INDEX sin IF EXISTS", (m) => !!m[1]);
    en(/\bDROP\s+COLUMN\s+(IF\s+EXISTS\b)?/, "DROP COLUMN sin IF EXISTS", (m) => !!m[1]);
    en(
      /\bDROP\s+FOREIGN\s+KEY\s+(IF\s+EXISTS\b)?/,
      "DROP FOREIGN KEY sin IF EXISTS",
      (m) => !!m[1],
    );
    en(
      /\bDROP\s+(?:CONSTRAINT|CHECK)\s+(IF\s+EXISTS\b)?/,
      "DROP CONSTRAINT sin IF EXISTS",
      (m) => !!m[1],
    );

    // Lo que esta sentencia quita con IF EXISTS cubre un ADD CONSTRAINT del mismo nombre MÁS ADELANTE.
    for (const m of texto.matchAll(
      new RegExp(
        String.raw`\bDROP\s+(?:CONSTRAINT|CHECK|FOREIGN\s+KEY)\s+IF\s+EXISTS\s+(${ID})`,
        "gi",
      ),
    )) {
      quitadas.add(sinComillas(m[1]!).toLowerCase());
    }

    if (!esCreateTable) {
      for (const m of texto.matchAll(
        new RegExp(
          String.raw`\bADD\s+CONSTRAINT\s+(IF\s+NOT\s+EXISTS\s+)?(${ID})?\s*(CHECK|FOREIGN\s+KEY|UNIQUE|PRIMARY)`,
          "gi",
        ),
      )) {
        const conIfNotExists = !!m[1];
        const nombre =
          m[2] && !/^(CHECK|FOREIGN|UNIQUE|PRIMARY)$/i.test(m[2])
            ? sinComillas(m[2]).toLowerCase()
            : null;
        const fkIfNotExists =
          /^FOREIGN/i.test(m[3]!) &&
          /^\s*IF\s+NOT\s+EXISTS\b/i.test(texto.slice(m.index! + m[0].length));
        if (conIfNotExists || fkIfNotExists) continue;
        if (nombre && quitadas.has(nombre)) continue;
        caer(
          base + m.index!,
          `ADD CONSTRAINT ${nombre ?? "(sin nombre)"} sin su DROP … IF EXISTS antes ni IF NOT EXISTS`,
        );
      }
      // CHECK / FOREIGN KEY sin CONSTRAINT: no tienen nombre que quitar antes.
      en(
        /\bADD\s+(CHECK|FOREIGN\s+KEY)\b(\s+IF\s+NOT\s+EXISTS\b)?/,
        "ADD CHECK/FOREIGN KEY sin nombre ni IF NOT EXISTS",
        (m) => !!m[2],
      );
    }
  }
  return fallos.sort((a, b) => a.linea - b.linea);
}

const migracionesConRegla = readdirSync(DIR, { withFileTypes: true })
  .filter(
    (d) => d.isDirectory() && /^\d{14}_/.test(d.name) && d.name.slice(0, 14) > ULTIMA_SIN_REGLA,
  )
  .map((d) => d.name)
  .sort();

describe("migraciones repetibles (posteriores a cobro_wise)", () => {
  it("el filtro ve las migraciones de la PDC (si no, el test no mira nada)", () => {
    expect(migracionesConRegla).toContain("20261216193215_huella_documento");
    expect(migracionesConRegla).not.toContain("20261216021608_cobro_wise");
  });

  it.each(migracionesConRegla)("%s se puede volver a lanzar", (nombre) => {
    const fichero = join("prisma", "migrations", nombre, "migration.sql");
    const fallos = noRepetibles(readFileSync(join(process.cwd(), fichero), "utf8"));
    expect(fallos.map((f) => `${fichero}:${f.linea}: ${f.motivo}`)).toEqual([]);
  });
});

describe("el detector", () => {
  it("caza cada forma no repetible, con su línea", () => {
    const sql = [
      "CREATE TABLE `A` (`id` INT);", // 1
      "CREATE UNIQUE INDEX `i` ON `A`(`id`);", // 2
      "ALTER TABLE `A` ADD COLUMN `b` INT;", // 3
      "ALTER TABLE `A` ADD `c` INT;", // 4
      "ALTER TABLE `A` ADD INDEX `j` (`b`);", // 5
      "DROP INDEX `i` ON `A`;", // 6
      "ALTER TABLE `A` DROP COLUMN `b`;", // 7
      "ALTER TABLE `A` DROP CONSTRAINT `k`;", // 8
      "ALTER TABLE `A` DROP FOREIGN KEY `f`;", // 9
      "ALTER TABLE `A` ADD CONSTRAINT `k2` CHECK (`b` > 0);", // 10
      "ALTER TABLE `A` ADD CONSTRAINT `f2` FOREIGN KEY (`b`) REFERENCES `B`(`id`);", // 11
      "DROP TABLE `A`;", // 12
      "ALTER TABLE `A` ADD CHECK (`b` > 0);", // 13
    ].join("\n");
    expect(noRepetibles(sql).map((f) => f.linea)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
  });

  it("deja pasar las formas repetibles", () => {
    const sql = [
      "-- CREATE TABLE `comentario` (sin IF NOT EXISTS, pero es un comentario)",
      "CREATE TABLE IF NOT EXISTS `A` (",
      "  `id` INT, `h` CHAR(64) COLLATE utf8mb4_bin,",
      "  UNIQUE INDEX `u`(`h`),",
      "  CONSTRAINT `c` CHECK (`id` > 0)",
      ");",
      "CREATE INDEX IF NOT EXISTS `i` ON `A`(`id`);",
      "ALTER TABLE `A` ADD COLUMN IF NOT EXISTS `b` INT;",
      "ALTER TABLE `A` ADD INDEX IF NOT EXISTS `j` (`b`);",
      "DROP INDEX IF EXISTS `i` ON `A`;",
      "ALTER TABLE `A` DROP COLUMN IF EXISTS `b`;",
      "ALTER TABLE `A` DROP CONSTRAINT IF EXISTS `k`;",
      "ALTER TABLE `A` ADD CONSTRAINT `k` CHECK (`id` > 0);",
      "ALTER TABLE `A` DROP FOREIGN KEY IF EXISTS `f`;",
      "ALTER TABLE `A` ADD CONSTRAINT `f` FOREIGN KEY (`id`) REFERENCES `B`(`id`);",
      "ALTER TABLE `A` ADD CONSTRAINT IF NOT EXISTS `k3` CHECK (`id` > 0);",
      "ALTER TABLE `A` ADD CONSTRAINT `f3` FOREIGN KEY IF NOT EXISTS (`id`) REFERENCES `B`(`id`);",
      "ALTER TABLE `A` MODIFY `datos` TEXT NULL;",
      "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no se puede: CREATE TABLE x; DROP TABLE y';",
      "DROP TABLE IF EXISTS `Z`;",
    ].join("\n");
    expect(noRepetibles(sql)).toEqual([]);
  });

  it("un DROP … IF EXISTS de OTRO nombre no cubre el ADD CONSTRAINT", () => {
    const sql =
      "ALTER TABLE `A` DROP CONSTRAINT IF EXISTS `otra`;\nALTER TABLE `A` ADD CONSTRAINT `k` CHECK (`id` > 0);";
    expect(noRepetibles(sql)).toEqual([{ linea: 2, motivo: expect.stringContaining("k") }]);
  });

  it("el DROP tiene que ir ANTES del ADD, no después", () => {
    const sql =
      "ALTER TABLE `A` ADD CONSTRAINT `k` CHECK (`id` > 0);\nALTER TABLE `A` DROP CONSTRAINT IF EXISTS `k`;";
    expect(noRepetibles(sql).map((f) => f.linea)).toEqual([1]);
  });
});
