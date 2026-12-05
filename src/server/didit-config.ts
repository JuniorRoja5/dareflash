/**
 * LA CONFIGURACIÓN DE DIDIT, LEÍDA DEL ENTORNO (PV2) — server-only.
 *
 * El cliente (`services/didit`) y los servicios reciben la configuración por parámetro; esto es el
 * BORDE que la lee de `env`, por petición (nunca al importar: el build no tiene entorno). `null` =
 * falta algo, y quien llama cierra: la sesión y el webhook responden 503.
 */
import "server-only";

import type { EntornoDidit } from "@/config/constants";
import { env } from "@/config/env";

import type { ConfigDidit } from "./services/didit";

/** Lo que hace falta para hablar con la API de Didit (crear, leer, borrar). */
export function configDidit(): ConfigDidit | null {
  const { DIDIT_API_KEY, DIDIT_WORKFLOW_ID, DIDIT_ENTORNO } = env;
  if (!DIDIT_API_KEY || !DIDIT_WORKFLOW_ID || !DIDIT_ENTORNO) return null;
  return { apiKey: DIDIT_API_KEY, workflowId: DIDIT_WORKFLOW_ID, entorno: DIDIT_ENTORNO };
}

/** Lo que hace falta para aceptar un webhook de Didit. */
export interface ConfigWebhookDidit {
  /** El secreto del destino del webhook (`secret_shared_key`). */
  secreto: string;
  /** El anterior, solo durante una rotación (Didit firma con los dos 24 h). */
  secretoAnterior: string | null;
  entorno: EntornoDidit;
  appId: string;
}

export function configWebhookDidit(): ConfigWebhookDidit | null {
  const { DIDIT_WEBHOOK_SECRET, DIDIT_WEBHOOK_SECRET_ANTERIOR, DIDIT_ENTORNO, DIDIT_APP_ID } = env;
  if (!DIDIT_WEBHOOK_SECRET || !DIDIT_ENTORNO || !DIDIT_APP_ID) return null;
  return {
    secreto: DIDIT_WEBHOOK_SECRET,
    secretoAnterior: DIDIT_WEBHOOK_SECRET_ANTERIOR ?? null,
    entorno: DIDIT_ENTORNO,
    appId: DIDIT_APP_ID,
  };
}
