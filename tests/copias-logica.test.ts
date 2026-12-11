/**
 * LAS COPIAS (PBK), la parte PURA: nombres, retención, calendario y el estado del aviso. Todo con fechas
 * fijas: ningún caso depende del día en que corre la suite.
 */
import { describe, expect, it } from "vitest";

import {
  aPodar,
  copiaDelDia,
  diaUtc,
  estadoCopias,
  fechaDeCopia,
  leerNombrePrueba,
  nombreCopia,
  nombrePrueba,
  proximaRevisionCopias,
  pruebasAPodar,
  semanaIso,
  tocaCopia,
  tocaPrueba,
  ultimaPruebaOk,
} from "../src/lib/copias";

const H = 3_600_000;
const D = 24 * H;
const utc = (iso: string) => new Date(iso);

/** Una copia por día, a las 03:15 UTC, durante `dias` días que acaban en `hasta`. */
function diarias(hasta: string, dias: number): string[] {
  const fin = utc(`${hasta}T03:15:00Z`).getTime();
  return Array.from({ length: dias }, (_, i) => nombreCopia(new Date(fin - i * D)));
}

describe("el nombre de una copia", () => {
  it("es bd/AAAA/MM/copia-AAAAMMDDTHHMMSSZ.sql.gz.gpg, en UTC", () => {
    expect(nombreCopia(utc("2026-12-11T03:15:07Z"))).toBe(
      "bd/2026/12/copia-20261211T031507Z.sql.gz.gpg",
    );
  });

  it("ida y vuelta: del nombre sale la misma fecha", () => {
    const f = utc("2027-01-31T23:59:59Z");
    expect(fechaDeCopia(nombreCopia(f))?.toISOString()).toBe(f.toISOString());
  });

  it("solo casa el patrón EXACTO, con el directorio de su fecha y una fecha real", () => {
    for (const malo of [
      "bd/2026/11/copia-20261211T031500Z.sql.gz.gpg", // directorio de otro mes
      "bd/2026/12/copia-20261211T031500Z.sql.gz", // sin cifrar
      "bd/2026/12/copia-20261211T031500.sql.gz.gpg", // sin Z
      "bd/2026/02/copia-20260231T031500Z.sql.gz.gpg", // 31 de febrero
      "otra/2026/12/copia-20261211T031500Z.sql.gz.gpg",
      "bd/2026/12/copia-20261211T031500Z.sql.gz.gpg.bak",
      "bd/2026/12/notas.txt",
    ]) {
      expect(fechaDeCopia(malo), malo).toBeNull();
    }
  });

  it("los resultados de la prueba: pruebas/prueba-<fecha>-ok|fallo.json", () => {
    const f = utc("2026-12-13T04:15:00Z");
    expect(nombrePrueba(f, true)).toBe("pruebas/prueba-20261213T041500Z-ok.json");
    expect(leerNombrePrueba(nombrePrueba(f, false))).toEqual({ fecha: f, ok: false });
    expect(leerNombrePrueba("pruebas/prueba-20261213T041500Z-quizas.json")).toBeNull();
  });
});

describe("la retención: 7 diarias, 4 semanales, 6 mensuales", () => {
  it("la PRIMERA ejecución, con la zona vacía salvo la de hoy: no borra nada", () => {
    const hoy = nombreCopia(utc("2026-12-11T03:15:00Z"));
    expect(aPodar([hoy], hoy)).toEqual([]);
  });

  it("con 7 o menos diarias, no borra nada", () => {
    const n = diarias("2026-12-11", 7);
    expect(aPodar(n, n[0]!)).toEqual([]);
  });

  it("con un año de diarias se quedan 7 + las semanales + las mensuales, nada más", () => {
    const n = diarias("2026-12-11", 365);
    const borrar = aPodar(n, n[0]!);
    const quedan = n.filter((x) => !borrar.includes(x));
    // 7 diarias (5-11 dic) + la más nueva de las semanas ISO 49 (ya dentro), 48, 47, 46 (3 nuevas) +
    // la más nueva de dic (dentro), nov (dentro por la semana 48), oct, sep, ago, jul (4 nuevas).
    expect(quedan.length).toBe(7 + 3 + 4);
    expect(quedan).toContain(n[0]);
    expect(quedan).toContain(nombreCopia(utc("2026-10-31T03:15:00Z"))); // la más nueva de octubre
    expect(quedan).toContain(nombreCopia(utc("2026-07-31T03:15:00Z"))); // la sexta mensual
    expect(quedan).not.toContain(nombreCopia(utc("2026-06-30T03:15:00Z")));
    expect(borrar.length).toBe(365 - quedan.length);
  });

  it("dos copias el mismo día: se queda la más nueva y la otra se borra", () => {
    const tarde = nombreCopia(utc("2026-12-11T09:00:00Z"));
    const pronto = nombreCopia(utc("2026-12-11T03:15:00Z"));
    expect(aPodar([pronto, tarde], tarde)).toEqual([pronto]);
  });

  it("solo borra nombres del PATRÓN: un fichero ajeno en la zona no se toca nunca", () => {
    const n = diarias("2026-12-11", 400);
    const ajenos = ["bd/2025/01/notas.txt", "bd/2025/01/copia-20250101T000000Z.sql", "otra-cosa"];
    const borrar = aPodar([...n, ...ajenos], n[0]!);
    for (const a of ajenos) expect(borrar).not.toContain(a);
  });

  /**
   * EL DIENTE. Con la copia de hoy FALLIDA (sin confirmar), la poda no borra NADA, por muchas que
   * sobren. Si la subida falla varios días, la retención no puede ir comiéndose las copias buenas.
   */
  it("con la copia de hoy FALLIDA (sin confirmar), no borra nada", () => {
    const n = diarias("2026-12-10", 400); // la de hoy (11) no llegó
    expect(aPodar(n, null)).toEqual([]);
    // Y una «confirmada» que no está en el destino tampoco vale (no se subió).
    expect(aPodar(n, nombreCopia(utc("2026-12-11T03:15:00Z")))).toEqual([]);
    // Control: con la de hoy confirmada, sí sobran.
    const hoy = nombreCopia(utc("2026-12-11T03:15:00Z"));
    expect(aPodar([hoy, ...n], hoy).length).toBeGreaterThan(300);
  });

  it("las pruebas: se quedan las N más nuevas, y solo del patrón", () => {
    const pruebas = Array.from({ length: 5 }, (_, i) =>
      nombrePrueba(new Date(utc("2026-12-13T04:15:00Z").getTime() - i * 7 * D), i % 2 === 0),
    );
    expect(pruebasAPodar([...pruebas, "pruebas/otra.json"], 3)).toEqual(pruebas.slice(3));
  });
});

describe("la semana ISO y el día, en UTC", () => {
  it("el 1 de enero puede ser de la última semana del año anterior", () => {
    expect(semanaIso(utc("2027-01-01T03:15:00Z"))).toBe("2026-W53");
    expect(semanaIso(utc("2026-12-28T03:15:00Z"))).toBe("2026-W53");
    expect(semanaIso(utc("2027-01-04T03:15:00Z"))).toBe("2027-W01");
  });

  it("la copia de un día la encuentra por su día UTC", () => {
    const n = diarias("2026-12-11", 3);
    expect(copiaDelDia(n, "2026-12-10")).toBe(nombreCopia(utc("2026-12-10T03:15:00Z")));
    expect(copiaDelDia(n, "2026-12-12")).toBeNull();
  });
});

describe("el calendario: copia diaria 03:15 UTC, prueba el domingo 04:15 UTC", () => {
  it("la copia toca pasada la hora, una vez por día", () => {
    expect(tocaCopia(utc("2026-12-11T03:14:59Z"), "2026-12-10")).toBe(false);
    expect(tocaCopia(utc("2026-12-11T03:15:00Z"), "2026-12-10")).toBe(true);
    expect(tocaCopia(utc("2026-12-11T03:15:00Z"), "2026-12-11")).toBe(false);
    // Recién arrancado a media tarde, sin nada resuelto: toca (se recupera la del día).
    expect(tocaCopia(utc("2026-12-11T17:00:00Z"), null)).toBe(true);
  });

  it("la prueba solo el domingo UTC, pasada su hora", () => {
    expect(tocaPrueba(utc("2026-12-13T04:15:00Z"), null)).toBe(true); // domingo
    expect(tocaPrueba(utc("2026-12-13T04:14:00Z"), null)).toBe(false);
    expect(tocaPrueba(utc("2026-12-12T04:15:00Z"), null)).toBe(false); // sábado
    expect(tocaPrueba(utc("2026-12-13T05:00:00Z"), "2026-12-13")).toBe(false);
  });

  /**
   * CAMBIO DE HORA. El último domingo de marzo (2027-03-28) y de octubre (2026-10-25) Europa cambia de
   * hora; en UTC no pasa nada: cada día tiene su copia a las 03:15 UTC, ni dos ni ninguna, y el nombre
   * lleva la hora UTC.
   */
  it("en los cambios de hora: una copia por día UTC, ni dos ni ninguna", () => {
    for (const dia of ["2026-10-25", "2027-03-28"]) {
      let resuelto: string | null = null;
      let copias = 0;
      const inicio = utc(`${dia}T00:00:00Z`).getTime();
      for (let t = inicio; t < inicio + D; t += 60_000) {
        if (tocaCopia(new Date(t), resuelto)) {
          copias++;
          resuelto = diaUtc(new Date(t));
          expect(new Date(t).toISOString()).toBe(`${dia}T03:15:00.000Z`);
        }
      }
      expect(copias, dia).toBe(1);
      expect(nombreCopia(utc(`${dia}T03:15:00Z`))).toContain(`${dia.replaceAll("-", "")}T031500Z`);
    }
  });

  it("la revisión del worker: la próxima a las 06:00 UTC", () => {
    expect(proximaRevisionCopias(utc("2026-12-11T05:59:59Z")).toISOString()).toBe(
      "2026-12-11T06:00:00.000Z",
    );
    expect(proximaRevisionCopias(utc("2026-12-11T06:00:00Z")).toISOString()).toBe(
      "2026-12-12T06:00:00.000Z",
    );
  });
});

describe("el estado que mira el aviso (26 h y 8 días)", () => {
  const ahora = utc("2026-12-12T06:00:00Z");
  const pruebaBuena = new Date(ahora.getTime() - 2 * D);

  it("copia de hace 25 h y prueba de hace 2 días: todo bien", () => {
    const e = estadoCopias(
      { ultimaCopia: new Date(ahora.getTime() - 25 * H), ultimaPruebaOk: pruebaBuena },
      ahora,
    );
    expect(e).toEqual({ ultimaHaceH: 25, pruebaOk: true, superado: false, motivos: [] });
  });

  it("26 h justas todavía no; 26 h y un segundo, sí", () => {
    const justo = estadoCopias(
      { ultimaCopia: new Date(ahora.getTime() - 26 * H), ultimaPruebaOk: pruebaBuena },
      ahora,
    );
    expect(justo.superado).toBe(false);
    const pasado = estadoCopias(
      { ultimaCopia: new Date(ahora.getTime() - 26 * H - 1000), ultimaPruebaOk: pruebaBuena },
      ahora,
    );
    expect(pasado.superado).toBe(true);
  });

  /** EL DIENTE del aviso: la última copia de hace 27 h avisa, y el motivo lo dice. */
  it("la última copia de hace 27 h: AVISA", () => {
    const e = estadoCopias(
      { ultimaCopia: new Date(ahora.getTime() - 27 * H), ultimaPruebaOk: pruebaBuena },
      ahora,
    );
    expect(e.superado).toBe(true);
    expect(e.ultimaHaceH).toBe(27);
    expect(e.motivos.join(" ")).toContain("hace 27 h");
  });

  it("sin ninguna copia, o con la prueba buena de hace más de 8 días: avisa", () => {
    expect(estadoCopias({ ultimaCopia: null, ultimaPruebaOk: pruebaBuena }, ahora).superado).toBe(
      true,
    );
    const vieja = estadoCopias(
      {
        ultimaCopia: new Date(ahora.getTime() - H),
        ultimaPruebaOk: new Date(ahora.getTime() - 8 * D - 1000),
      },
      ahora,
    );
    expect(vieja).toMatchObject({ superado: true, pruebaOk: false });
  });

  it("la última prueba BUENA: las fallidas no cuentan", () => {
    const n = [
      nombrePrueba(utc("2026-12-06T04:15:00Z"), true),
      nombrePrueba(utc("2026-12-13T04:15:00Z"), false),
    ];
    expect(ultimaPruebaOk(n)?.toISOString()).toBe("2026-12-06T04:15:00.000Z");
  });
});
