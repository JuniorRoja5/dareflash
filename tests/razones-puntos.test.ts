/**
 * TODA RAZÓN DEL CATÁLOGO TIENE COPY EN LAS DOS VOCES.
 *
 * El historial de puntos se pinta en dos sitios —el inspector del panel (tercera persona, mira la
 * cuenta de otro) y /puntos (segunda, es la tuya)— y una razón sin copy NO falla: se enseña su código
 * crudo («REGISTERED_WITH_REFERRAL») en medio de una lista en castellano. Eso es justo lo que pasa
 * cuando se añade una acción y se olvida una de las dos pantallas, así que aquí se exige a la vez.
 *
 * Y SE EXIGE CONTRA `ACCIONES_PUNTOS`, no contra una lista escrita aquí: añadir una acción al
 * catálogo sin darle copy cae en rojo sin que nadie tenga que acordarse de tocar este test.
 *
 * Para romperlo: quitar una entrada de cualquiera de los dos mapas (rojo), o añadir una acción a
 * `ACCIONES_PUNTOS` sin copy (rojo).
 */
import { describe, expect, it } from "vitest";

import { ACCIONES_PUNTOS, RAZON_AJUSTE_ADMIN, RAZON_BAJA_CUENTA } from "../src/config/constants";
import { razonHumana, RAZONES_CONOCIDAS } from "../src/lib/razones-puntos";
import { es } from "../src/textos/es";
import { crearT } from "../src/textos/plantilla";
import { etiquetaAccion, razonPropia } from "../src/textos/razones-puntos";

/** La voz PROPIA, con sus palabras del diccionario desde la P5b2a (la decisión sigue en el lib). */
const tRazones = crearT(es.razonesPuntos, "es");
const razonHumanaPropia = (razon: string, delta?: number) => razonPropia(tRazones, razon, delta);

describe("el catálogo de razones está completo", () => {
  it("son las nueve acciones más el ajuste manual y la baja de la cuenta, sin repetidos", () => {
    expect(RAZONES_CONOCIDAS).toHaveLength(ACCIONES_PUNTOS.length + 2);
    expect(new Set(RAZONES_CONOCIDAS).size).toBe(RAZONES_CONOCIDAS.length);
    expect(RAZONES_CONOCIDAS).toContain(RAZON_AJUSTE_ADMIN);
    expect(RAZONES_CONOCIDAS).toContain(RAZON_BAJA_CUENTA);
    for (const a of ACCIONES_PUNTOS) expect(RAZONES_CONOCIDAS).toContain(a.razon);
  });
});

describe("las dos voces", () => {
  it.each(["razonHumana", "razonHumanaPropia"] as const)(
    "%s traduce TODAS las razones conocidas (ninguna se cuela como código)",
    (cual) => {
      const traducir = cual === "razonHumana" ? razonHumana : razonHumanaPropia;
      for (const razon of RAZONES_CONOCIDAS) {
        const texto = traducir(razon);
        // La señal de "sin copy" es que devuelve la razón tal cual: MAYÚSCULAS y guiones bajos.
        expect(texto, `${razon} sin copy en ${cual}`).not.toBe(razon);
        expect(texto, `${razon} suena a constante`).not.toMatch(/^[A-Z0-9_]+$/);
        expect(texto.trim().length, razon).toBeGreaterThan(3);
      }
    },
  );

  it("son voces DISTINTAS: ninguna razón dice lo mismo en las dos", () => {
    // Si alguien "simplificara" copiando un mapa sobre el otro, el panel acabaría tuteando al admin
    // sobre la cuenta de un tercero ("Ganaste un reto" en la ficha de otra persona).
    for (const razon of RAZONES_CONOCIDAS) {
      expect(razonHumana(razon), razon).not.toBe(razonHumanaPropia(razon));
    }
  });

  it("una razón desconocida se devuelve TAL CUAL, no se le inventa un nombre", () => {
    expect(razonHumana("RAZON_QUE_NO_EXISTE")).toBe("RAZON_QUE_NO_EXISTE");
    expect(razonHumanaPropia("RAZON_QUE_NO_EXISTE")).toBe("RAZON_QUE_NO_EXISTE");
  });
});

describe("el ajuste del equipo se dice por su SIGNO", () => {
  it("si suma, lo dice; si resta, también", () => {
    // "Ajuste del equipo" era cierto y no servía: el usuario tenía que deducir del número de al
    // lado si le habían dado o quitado puntos.
    expect(razonHumanaPropia(RAZON_AJUSTE_ADMIN, 40)).toMatch(/añadió/);
    expect(razonHumanaPropia(RAZON_AJUSTE_ADMIN, -20)).toMatch(/retiró/);
  });

  it("y los dos textos son DISTINTOS entre sí", () => {
    expect(razonHumanaPropia(RAZON_AJUSTE_ADMIN, 1)).not.toBe(
      razonHumanaPropia(RAZON_AJUSTE_ADMIN, -1),
    );
  });

  it("sin importe, cae al texto neutro: sigue siendo cierto", () => {
    const neutro = razonHumanaPropia(RAZON_AJUSTE_ADMIN);
    expect(neutro).toBe(razonHumanaPropia(RAZON_AJUSTE_ADMIN, 0));
    expect(neutro).not.toMatch(/añadió|retiró/);
  });

  it("NO repite la cifra ni cuenta el porqué", () => {
    // El importe ya va en su columna. Y el porqué es la nota interna, que no viaja al dueño.
    for (const delta of [40, -20]) {
      const texto = razonHumanaPropia(RAZON_AJUSTE_ADMIN, delta);
      expect(texto, "repite el número").not.toMatch(/\d/);
      expect(texto, "insinúa un motivo que no se cuenta").not.toMatch(/porque|motivo|sanci/i);
    }
  });

  it("y el signo NO cambia el resto de motivos: solo el ajuste va en dos direcciones", () => {
    for (const razon of RAZONES_CONOCIDAS) {
      if (razon === RAZON_AJUSTE_ADMIN) continue;
      expect(razonHumanaPropia(razon, 10), razon).toBe(razonHumanaPropia(razon, -10));
    }
  });
});

describe("la tabla «Cómo ganar puntos» (P5b2a)", () => {
  it("cada acción del catálogo tiene su etiqueta en el diccionario, con la cifra de la config", () => {
    // Una acción nueva sin su clave saldría en la tabla con su código (`VIDEO_50_LIKES`) y nada se
    // pondría rojo: `etiquetaAccion` cae a la razón tal cual, que es lo correcto para un dato raro.
    const t = crearT(es.puntos, "es");
    for (const a of ACCIONES_PUNTOS) {
      const etiqueta = etiquetaAccion(t, a.razon);
      expect(etiqueta, `sin etiqueta: ${a.razon}`).not.toBe(a.razon);
      expect(etiqueta, a.razon).not.toMatch(/\{n\}/);
    }
  });
});
