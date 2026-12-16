/**
 * CUENTAS DE COBRO PARA LAS FIXTURES (PCI).
 *
 * Desde la PCI el servicio de métodos de cobro recibe la cuenta YA validada contra Wise (`DatosCuenta`,
 * forma v2): el formulario y la ruta piden los requisitos y validan antes de llamarlo. Los tests que
 * solo necesitan «una cuenta guardada» no tienen por qué pasar por Wise, así que la construyen aquí,
 * con la forma EXACTA que deja `prepararCuenta` para una cuenta IBAN en euros (los campos y etiquetas
 * de la fixture real `requisitos-EUR-es.json`) y una dirección completa.
 */
import { normalizarIban } from "@/lib/retirada";
import type { DatosCuenta } from "@/lib/datos-cobro";

/** La forma de antes de la PCI, la que usaban las fixtures: se convierte a una cuenta IBAN en euros. */
export interface IbanDeFixture {
  /** El `metodo` de la forma vieja; siempre `BANK`, se acepta para no reescribir cada fixture. */
  metodo?: "BANK";
  iban: string;
  titular: string;
}

export function cuentaDeIban(d: IbanDeFixture): DatosCuenta {
  const iban = normalizarIban(d.iban);
  return {
    v: 2,
    pais: iban.slice(0, 2),
    moneda: "EUR",
    tipo: "iban",
    tituloTipo: "Dentro de Europa",
    campos: [{ clave: "IBAN", etiqueta: "IBAN", valor: iban }],
    direccion: [
      { clave: "address.country", etiqueta: "País", valor: iban.slice(0, 2) },
      { clave: "address.city", etiqueta: "Ciudad", valor: "Madrid" },
      {
        clave: "address.firstLine",
        etiqueta: "Dirección del destinatario",
        valor: "Calle Mayor 1",
      },
      { clave: "address.postCode", etiqueta: "Código postal", valor: "28013" },
    ],
    titular: d.titular,
  };
}

/**
 * EL CUERPO que manda el formulario para esa misma cuenta (`POST /api/metodos-pago`, `PUT …/[id]`):
 * país, moneda, tipo y los valores con las claves de Wise. La ruta lo valida contra el Wise falso
 * (`levantarWiseFalso`, fixture `requisitos-EUR-es.json`).
 */
export function cuerpoDeIban(d: IbanDeFixture) {
  const iban = normalizarIban(d.iban);
  return {
    metodo: "BANK",
    pais: iban.slice(0, 2),
    moneda: "EUR",
    tipo: "iban",
    valores: {
      legalType: "PRIVATE",
      IBAN: d.iban,
      "address.country": iban.slice(0, 2),
      "address.city": "Madrid",
      "address.firstLine": "Calle Mayor 1",
      "address.postCode": "28013",
    },
    titular: d.titular,
  };
}
