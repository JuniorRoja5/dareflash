/**
 * ¿ES UN CÓDIGO DE MONEDA ISO 4217? — puro.
 *
 * La lista la pone la plataforma (`Intl.supportedValuesOf("currency")`, la del ICU), no una tabla
 * escrita a mano. Se usa en el SERVIDOR, antes de poner una moneda en una URL de Wise: ahí solo entra
 * un código que existe, en mayúsculas, nunca lo que escribió alguien tal cual.
 */
let codigos: ReadonlySet<string> | null = null;

function lista(): ReadonlySet<string> {
  codigos ??= new Set(Intl.supportedValuesOf("currency"));
  return codigos;
}

export function esMonedaIso(valor: unknown): valor is string {
  return typeof valor === "string" && /^[A-Z]{3}$/.test(valor) && lista().has(valor);
}
