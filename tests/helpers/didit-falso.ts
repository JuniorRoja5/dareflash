/**
 * DOBLES DE DIDIT PARA LOS TESTS (PV2). Ningún test habla con Didit de verdad.
 *
 *  - `diditSinUso`: para quien construye el registro de jobs sin ejercitar la verificación.
 *  - `clienteDiditFalso`: un cliente programable que apunta lo que se le pide.
 */
import type {
  ClienteDidit,
  ConfigDidit,
  DecisionDidit,
  SesionCreada,
} from "../../src/server/services/didit";

const noUsado = async (): Promise<never> => {
  throw new Error("Didit no se usa en este test");
};

/** Para `construirRegistro` en tests que no tocan la verificación. */
export const diditSinUso: {
  cliente: ClienteDidit;
  config: () => ConfigDidit | null;
  appUrl: () => string;
} = {
  cliente: { crearSesion: noUsado, leerDecision: noUsado, borrarSesion: noUsado },
  config: () => null,
  appUrl: () => "https://x.test",
};

export interface DiditFalso extends ClienteDidit {
  /** Lo que se le ha pedido, en orden: `crear`, `leer:<id>`, `borrar:<id>`. */
  llamadas: string[];
}

/** Un cliente programable. Cada respuesta puede ser un valor o una función que lanza. */
export function clienteDiditFalso(programa: {
  crear?: () => Promise<SesionCreada>;
  decision?: (sessionId: string) => Promise<DecisionDidit>;
  borrar?: (sessionId: string) => Promise<void>;
}): DiditFalso {
  const llamadas: string[] = [];
  return {
    llamadas,
    async crearSesion() {
      llamadas.push("crear");
      if (!programa.crear) throw new Error("crearSesion no programado");
      return programa.crear();
    },
    async leerDecision(_config, sessionId) {
      llamadas.push(`leer:${sessionId}`);
      if (!programa.decision) throw new Error("leerDecision no programado");
      return programa.decision(sessionId);
    },
    async borrarSesion(_config, sessionId) {
      llamadas.push(`borrar:${sessionId}`);
      if (programa.borrar) await programa.borrar(sessionId);
    },
  };
}
