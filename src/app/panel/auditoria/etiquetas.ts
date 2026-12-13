import type { AuditAccion } from "@/config/constants";
import type { ObjetoAuditoria, QuienAuditoria } from "@/server/services/auditoria-panel";
import type { Textos } from "@/textos/servidor";
import type { FuncionT } from "@/textos/plantilla";

/**
 * LAS FRASES DE LA AUDITORÍA (PQA): lo que devuelve `listarAuditoria` (datos) a lo que se lee.
 *
 * `accion_${AuditAccion}` es una clave TIPADA: una acción nueva en `VALORES_AUDIT_ACCION` sin su frase
 * en `auditoria` no compila aquí. Y `auditoria-acciones` lo vuelve a decir con el nombre de la que falta.
 */
type T = FuncionT<Textos["auditoria"]>;

export function fraseAccion(t: T, accion: AuditAccion | null): string {
  return accion === null ? t("accionDesconocida") : t(`accion_${accion}`);
}

export function textoQuien(t: T, q: QuienAuditoria): string {
  switch (q.tipo) {
    case "persona":
      return `@${q.handle}`;
    case "eliminada":
      return t("cuentaEliminada");
    case "sistema":
      return t("quienSistema");
  }
}

/** Las exportaciones que existen hoy (los `tipo` de los dos export del panel). */
const EXPORTS = { retiradas: 1, ajustes: 1, patrocinios: 1, ganadores: 1 } as const;
const esExportConocido = (v: string): v is keyof typeof EXPORTS => Object.hasOwn(EXPORTS, v);

export function textoObjeto(t: T, o: ObjetoAuditoria): string {
  switch (o.tipo) {
    case "ninguno":
      return t("objeto_ninguno");
    case "yaNoExiste":
      return t("objeto_yaNoExiste");
    case "usuario":
      return textoQuien(t, o.quien);
    case "empresa":
      return o.nombre;
    case "video":
      return t("objeto_video", { quien: textoQuien(t, o.quien) });
    case "comentario":
      return t("objeto_comentario", { quien: textoQuien(t, o.quien) });
    case "metodo":
      return t("objeto_metodo", { quien: textoQuien(t, o.quien) });
    case "cobro":
      return t("objeto_cobro", { quien: textoQuien(t, o.quien) });
    case "campana":
      return t("objeto_campana", { nombre: o.nombre });
    case "propuesta":
      return t("objeto_propuesta", { titulo: o.titulo });
    case "reto":
      return t("objeto_reto", { titulo: o.titulo });
    case "export":
      return esExportConocido(o.cual) ? t(`objeto_export_${o.cual}`) : t("objeto_export");
  }
}
