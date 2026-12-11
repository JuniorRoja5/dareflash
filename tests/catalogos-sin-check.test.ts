/**
 * LAS COLUMNAS DE CATÁLOGO QUE NO LLEVAN CHECK, A PROPÓSITO (PCK2 · B).
 *
 * `Job.type`, `Notification.tipo` y `refType`, `AuditLog.action` y `targetType`, los `refType` de los
 * cuatro ledgers y el `reason` del PointsLedger crecen con cada función nueva: un CHECK obligaría a una migración por cada job, aviso o
 * acción. Su red es este censo, con el COMPROBADOR DE TIPOS (`helpers/censo-escrituras`): cada sitio que
 * escribe la columna se localiza por AST y TypeScript dice qué valores puede llevar. Tienen que ser
 * literales de la unión de su constante. Un `string` suelto es rojo con fichero y línea, aunque hoy valga
 * bien: es lo que mañana dejaría pasar uno malo.
 *
 * LOS LEDGERS se escriben por su primitivo (`applyPoints`, `applyWallet`, `applyBoostCredits`,
 * `aplicarCreditos[EnTx]`), que reenvía el `refType` que le dan: se censan las LLAMADAS, y el primitivo
 * (y el reenvío de `aplicarCreditos`) son las únicas escrituras exentas, por nombre de función.
 *
 * ¿Y COMPROBAR LA BD DE TEST AL TERMINAR LA SUITE? No es fiable: cada fichero VACÍA su BD al empezar
 * (`resetDb`), así que lo que queda al final es lo del último test de cada worker, distinto en cada
 * ejecución. Un test que mira eso pasa o falla según el reparto de ficheros, y uno verde no dice nada de
 * los otros cuatrocientos. El censo por tipos cubre TODAS las escrituras, en cada ejecución.
 *
 * EL `reason` DEL PointsLedger, igual: solo lo escribe `applyPoints`, y cada llamada pasa un literal de
 * `VALORES_RAZON_PUNTOS` (por qué sin CHECK: su docblock en `constants.ts`). La lista es exactamente la
 * tabla de puntos más el ajuste del admin: una acción nueva sin su razón, o al revés, es rojo.
 *
 * Para romperlo: escribir `action: accion` con `accion: string`, o un literal que no esté en su unión,
 * en cualquier sitio (rojo con fichero y línea); quitar un valor de una unión que el código escribe.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  ACCIONES_PUNTOS,
  RAZON_AJUSTE_ADMIN,
  RAZON_BAJA_CUENTA,
  REF_BOOST_ACTIVACION,
  REF_BOOST_STRIPE,
  REF_BOOST_VIP,
  REF_CREDITOS_STRIPE,
  REF_WALLET_AJUSTE_ADMIN,
  VALORES_AUDIT_ACCION,
  VALORES_AUDIT_TARGET,
  VALORES_JOB_TYPE,
  VALORES_RAZON_PUNTOS,
  VALORES_REF_BOOST,
  VALORES_REF_CREDITO,
  VALORES_REF_NOTIFICACION,
  VALORES_REF_PUNTOS,
  VALORES_REF_WALLET,
  VALORES_TIPO_NOTIFICACION,
} from "../src/config/constants";

import { type Escritura, escriturasDe, escriturasEnLlamadas } from "./helpers/censo-escrituras";

/** Lo que no cuadra: un tipo que no es de literales, o un literal fuera de la unión. */
function fueraDeLaUnion(escrituras: Escritura[], union: readonly string[]): string[] {
  return escrituras.flatMap((e) =>
    e.valores === null
      ? [`${e.donde} (${e.funcion}): el valor es \`${e.tipo}\`, no un literal de la unión`]
      : e.valores
          .filter((v) => !union.includes(v))
          .map((v) => `${e.donde} (${e.funcion}): «${v}» no está en la unión`),
  );
}

// El comprobador de tipos construye el programa entero una vez: ~1 min. Un solo `describe` lo reparte.
const LENTO = 240_000;

describe("cada escritura usa un valor de su unión", () => {
  it(
    "Job.type",
    () => {
      const e = escriturasDe("job", "type");
      // Control: el censo ve las escrituras (si no viera ninguna, estaría verde y ciego).
      expect(e.map((x) => x.donde)).toContain("src/server/email/send.ts:42");
      expect(e.length).toBeGreaterThanOrEqual(9);
      expect(fueraDeLaUnion(e, VALORES_JOB_TYPE)).toEqual([]);
    },
    LENTO,
  );

  it("y cada tipo del registro de jobs está en la unión", () => {
    const registro = readFileSync(
      path.join(__dirname, "..", "src", "server", "jobs", "registry.ts"),
      "utf8",
    );
    const claves = [...registro.matchAll(/^ {4}([A-Z_]+): \{$/gm)].map((m) => m[1]!);
    expect(claves.length).toBeGreaterThanOrEqual(6);
    expect(claves.filter((c) => !(VALORES_JOB_TYPE as readonly string[]).includes(c))).toEqual([]);
  });

  it(
    "Notification.tipo y Notification.refType",
    () => {
      const tipo = escriturasDe("notification", "tipo");
      const ref = escriturasDe("notification", "refType");
      expect(tipo.length).toBeGreaterThanOrEqual(2);
      expect(fueraDeLaUnion(tipo, VALORES_TIPO_NOTIFICACION)).toEqual([]);
      expect(fueraDeLaUnion(ref, VALORES_REF_NOTIFICACION)).toEqual([]);
    },
    LENTO,
  );

  it(
    "AuditLog.action y AuditLog.targetType",
    () => {
      const accion = escriturasDe("auditLog", "action");
      const objetivo = escriturasDe("auditLog", "targetType");
      expect(accion.length).toBeGreaterThanOrEqual(20);
      expect(accion.map((x) => x.funcion)).toContain(
        "src/server/services/retirada-admin.ts#transicionarRetirada",
      );
      expect(fueraDeLaUnion(accion, VALORES_AUDIT_ACCION)).toEqual([]);
      expect(fueraDeLaUnion(objetivo, VALORES_AUDIT_TARGET)).toEqual([]);
    },
    LENTO,
  );

  /**
   * El primitivo de cada ledger: escribe el `refType` que le pasan, y por eso se censa a quien llama.
   * Desde la PBC la fila la arma `params…` (la comparten `apply…` y `apply…EnTx`, la versión que corre
   * dentro de la transacción del borrado): las llamadas se censan a las DOS.
   */
  const PRIMITIVOS: Record<string, string[]> = {
    pointsLedger: ["src/server/services/ledger.ts#paramsPuntos"],
    walletLedger: ["src/server/services/ledger.ts#paramsWallet"],
    boostLedger: ["src/server/services/ledger.ts#paramsBoost"],
    creditoLedger: ["src/server/services/creditos.ts#aplicarCreditosEnTx"],
  };

  it.each([
    ["pointsLedger", ["applyPoints", "applyPointsEnTx"], VALORES_REF_PUNTOS],
    ["walletLedger", ["applyWallet", "applyWalletEnTx"], VALORES_REF_WALLET],
    ["boostLedger", ["applyBoostCredits", "applyBoostCreditsEnTx"], VALORES_REF_BOOST],
    ["creditoLedger", ["aplicarCreditosEnTx", "aplicarCreditos"], VALORES_REF_CREDITO],
  ] as const)(
    "%s.refType: solo lo escribe su primitivo, y cada llamada pasa un valor de la unión",
    (delegado, funciones, union) => {
      const directas = escriturasDe(delegado, "refType").map((e) => e.funcion);
      expect(directas, "otra escritura del ledger fuera de su primitivo").toEqual(
        PRIMITIVOS[delegado],
      );
      // El único reenvío: `aplicarCreditos` envuelve a `aplicarCreditosEnTx` en su transacción.
      const llamadas = funciones
        .flatMap((f) => escriturasEnLlamadas(f, 1, "refType"))
        .filter((e) => e.funcion !== "src/server/services/creditos.ts#aplicarCreditos");
      expect(llamadas.length).toBeGreaterThanOrEqual(3);
      expect(fueraDeLaUnion(llamadas, union)).toEqual([]);
    },
    LENTO,
  );

  it(
    "PointsLedger.reason: solo lo escribe applyPoints, y cada llamada pasa un motivo de la unión",
    () => {
      const directas = escriturasDe("pointsLedger", "reason").map((e) => e.funcion);
      expect(directas, "otra escritura del ledger fuera de su primitivo").toEqual(
        PRIMITIVOS.pointsLedger,
      );
      const llamadas = ["applyPoints", "applyPointsEnTx"].flatMap((f) =>
        escriturasEnLlamadas(f, 1, "reason"),
      );
      // Control: ve las siete llamadas de hoy, también las dos del cierre (una sola línea, un `map`).
      expect(llamadas.length).toBeGreaterThanOrEqual(7);
      expect(llamadas.map((e) => e.funcion)).toContain(
        "src/server/services/cierre-reto.ts#otorgarPuntosDelCierre",
      );
      expect(fueraDeLaUnion(llamadas, VALORES_RAZON_PUNTOS)).toEqual([]);
    },
    LENTO,
  );

  it("la unión de razones es la tabla de puntos más el ajuste del admin y la baja", () => {
    expect([...VALORES_RAZON_PUNTOS].sort()).toEqual(
      [...ACCIONES_PUNTOS.map((a) => a.razon), RAZON_AJUSTE_ADMIN, RAZON_BAJA_CUENTA].sort(),
    );
  });

  it("las referencias con nombre propio son de su unión", () => {
    expect(VALORES_REF_WALLET).toContain(REF_WALLET_AJUSTE_ADMIN);
    expect(VALORES_REF_BOOST).toEqual(
      expect.arrayContaining([REF_BOOST_STRIPE, REF_BOOST_ACTIVACION, REF_BOOST_VIP]),
    );
    expect(VALORES_REF_CREDITO).toContain(REF_CREDITOS_STRIPE);
  });
});
