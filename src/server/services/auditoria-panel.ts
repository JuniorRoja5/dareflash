import "server-only";

import { VALORES_AUDIT_ACCION, type AuditAccion } from "@/config/constants";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { codificarCursorTiempo, decodificarCursorTiempo, dondeDesde } from "@/lib/cursor-tiempo";
import type { RangoExport } from "@/lib/rango-export";

import { titulosDePropuestas } from "./retos-empresa";

/**
 * LA AUDITORÍA DEL PANEL (PQA) — leer `AuditLog`, de la fila más reciente atrás, SIN tocar nada.
 *
 * ┌─ POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────┐
 * │ Los textos del panel prometen «queda en la auditoría» y la tabla se escribe desde el primer día│
 * │ (cada escritor está censado en `catalogos-sin-check`), pero no había dónde verla: solo por SQL.│
 * │ Una auditoría que solo se puede consultar por SQL no la consulta nadie.                        │
 * └───────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * DEVUELVE DATOS, NO FRASES: quién (una persona, una cuenta eliminada o el sistema) y a qué apunta la
 * fila, ya resuelto a lo que una persona reconoce (un @handle, el título de un reto, el nombre de una
 * empresa). La frase la compone la página con el diccionario (`auditoria.*`). NUNCA sale un id.
 *
 * EL `metadata` NO SALE DE AQUÍ, salvo el `userId` que algunas filas guardan para saber DE QUIÉN es
 * un método de cobro o un cobro (se resuelve a su handle y no se devuelve). Ese JSON puede llevar un
 * correo (los scripts de admin), una huella o la pista de un IBAN, motivos escritos a mano: la
 * pantalla no los enseña, ni en claro ni enmascarados. El detalle del dinero tiene sus pantallas
 * (ajustes de saldo, cobros) con sus propias reglas.
 *
 * KEYSET sobre `(createdAt, id)` con un índice por cada forma de la consulta: sin filtro
 * `[createdAt, id]`, por acción `[action, createdAt, id]` y por quién `[actorId, createdAt, id]`.
 */

/** Quién hizo algo, o a quién se refiere. */
export type QuienAuditoria =
  | { tipo: "persona"; handle: string }
  /** Borrada (`deletedAt`), o una fila que ya no existe: «Cuenta eliminada». */
  | { tipo: "eliminada" }
  /** Sin actor: un proceso automático o un script de administración. */
  | { tipo: "sistema" };

/** A qué apunta la fila, ya legible. */
export type ObjetoAuditoria =
  | { tipo: "ninguno" }
  | { tipo: "yaNoExiste" }
  | { tipo: "usuario"; quien: QuienAuditoria }
  | { tipo: "empresa"; nombre: string }
  | { tipo: "video" | "comentario" | "metodo" | "cobro"; quien: QuienAuditoria }
  | { tipo: "campana"; nombre: string }
  | { tipo: "propuesta" | "reto"; titulo: string }
  | { tipo: "export"; cual: string };

export interface FilaAuditoria {
  id: string;
  createdAt: Date;
  /** La acción del catálogo, o `null` si la fila trae una que ya no está en él (historia vieja). */
  accion: AuditAccion | null;
  quien: QuienAuditoria;
  objeto: ObjetoAuditoria;
}

export interface FiltroAuditoria {
  accion?: AuditAccion | null;
  /** El id de quien actuó, o `"SISTEMA"` para las filas sin actor. */
  actor?: string | null;
  rango?: RangoExport | null;
}

export interface PaginaAuditoria {
  items: FilaAuditoria[];
  proximoCursor: string | null;
}

export const AUDITORIA_LIMITE = 25;
export const ACTOR_SISTEMA = "SISTEMA";

const esAccion = (v: string): v is AuditAccion =>
  (VALORES_AUDIT_ACCION as readonly string[]).includes(v);

/** El `userId` que guardan las filas de un método de cobro o de un cobro. Nada más del JSON. */
function userIdDe(meta: Prisma.JsonValue | null): string | null {
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return null;
  const v = meta["userId"];
  return typeof v === "string" && v.length > 0 ? v : null;
}

export async function listarAuditoria(
  db: PrismaClient,
  opts: FiltroAuditoria & { cursor?: string | null } = {},
): Promise<PaginaAuditoria> {
  const desde = decodificarCursorTiempo(opts.cursor);
  const where: Prisma.AuditLogWhereInput = {
    ...(opts.accion ? { action: opts.accion } : {}),
    ...(opts.actor ? { actorId: opts.actor === ACTOR_SISTEMA ? null : opts.actor } : {}),
    ...(opts.rango ? { createdAt: { gte: opts.rango.desde, lt: opts.rango.hasta } } : {}),
  };
  // El rango y el keyset tocan los dos `createdAt`: el keyset va en un `AND` para no pisarse.
  const filas = await db.auditLog.findMany({
    where: { AND: [where, dondeDesde(desde)] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: AUDITORIA_LIMITE + 1,
    select: {
      id: true,
      actorId: true,
      action: true,
      targetType: true,
      targetId: true,
      metadata: true,
      createdAt: true,
    },
  });
  const hayMas = filas.length > AUDITORIA_LIMITE;
  const pagina = hayMas ? filas.slice(0, AUDITORIA_LIMITE) : filas;
  const ultima = pagina[pagina.length - 1];

  // LOS OBJETOS, UNA CONSULTA POR TIPO (no una por fila).
  const idsDe = (tipo: string) => [
    ...new Set(pagina.filter((f) => f.targetType === tipo && f.targetId).map((f) => f.targetId!)),
  ];
  const [videos, comentarios, empresas, campanas, propuestas, retos] = await Promise.all([
    db.video.findMany({
      where: { id: { in: idsDe("VIDEO") } },
      select: { id: true, userId: true },
    }),
    db.comment.findMany({
      where: { id: { in: idsDe("COMMENT") } },
      select: { id: true, userId: true },
    }),
    db.empresa.findMany({
      where: { id: { in: idsDe("EMPRESA") } },
      select: { id: true, nombre: true },
    }),
    db.publicidad.findMany({
      where: { id: { in: idsDe("PUBLICIDAD") } },
      select: { id: true, nombre: true },
    }),
    titulosDePropuestas(db, idsDe("RETO_SOLICITUD")),
    db.challenge.findMany({
      where: { id: { in: idsDe("CHALLENGE") } },
      select: { id: true, title: true },
    }),
  ]);
  const autorVideo = new Map(videos.map((v) => [v.id, v.userId]));
  const autorComentario = new Map(comentarios.map((c) => [c.id, c.userId]));
  const nombreEmpresa = new Map(empresas.map((e) => [e.id, e.nombre]));
  const nombreCampana = new Map(campanas.map((c) => [c.id, c.nombre]));
  const tituloPropuesta = propuestas;
  const tituloReto = new Map(retos.map((r) => [r.id, r.title]));

  // LAS PERSONAS, en una sola consulta: quien actuó y a quien se refiere cada objeto.
  const idsPersona = new Set<string>();
  for (const f of pagina) {
    if (f.actorId) idsPersona.add(f.actorId);
    if (f.targetType === "USER" && f.targetId) idsPersona.add(f.targetId);
    if (f.targetType === "PAYMENT_METHOD" || f.targetType === "WITHDRAWAL") {
      const u = userIdDe(f.metadata);
      if (u) idsPersona.add(u);
    }
  }
  for (const u of [...autorVideo.values(), ...autorComentario.values()]) idsPersona.add(u);
  const personas = await db.user.findMany({
    where: { id: { in: [...idsPersona] } },
    select: { id: true, username: true, deletedAt: true },
  });
  const porId = new Map(personas.map((p) => [p.id, p]));

  /** Una persona por su id. Borrada o inexistente: «Cuenta eliminada» (su handle está anonimizado). */
  const persona = (id: string | null | undefined): QuienAuditoria => {
    const p = id ? porId.get(id) : undefined;
    return p && p.deletedAt === null
      ? { tipo: "persona", handle: p.username }
      : { tipo: "eliminada" };
  };

  const objetoDe = (f: (typeof pagina)[number]): ObjetoAuditoria => {
    const id = f.targetId;
    switch (f.targetType) {
      case null:
        return { tipo: "ninguno" };
      case "USER":
        return { tipo: "usuario", quien: persona(id) };
      case "EMPRESA": {
        const n = id ? nombreEmpresa.get(id) : undefined;
        return n !== undefined ? { tipo: "empresa", nombre: n } : { tipo: "yaNoExiste" };
      }
      case "VIDEO": {
        const u = id ? autorVideo.get(id) : undefined;
        return u !== undefined ? { tipo: "video", quien: persona(u) } : { tipo: "yaNoExiste" };
      }
      case "COMMENT": {
        const u = id ? autorComentario.get(id) : undefined;
        return u !== undefined ? { tipo: "comentario", quien: persona(u) } : { tipo: "yaNoExiste" };
      }
      case "PUBLICIDAD": {
        const n = id ? nombreCampana.get(id) : undefined;
        return n !== undefined ? { tipo: "campana", nombre: n } : { tipo: "yaNoExiste" };
      }
      case "RETO_SOLICITUD": {
        const t = id ? tituloPropuesta.get(id) : undefined;
        return t !== undefined ? { tipo: "propuesta", titulo: t } : { tipo: "yaNoExiste" };
      }
      case "CHALLENGE": {
        const t = id ? tituloReto.get(id) : undefined;
        return t !== undefined ? { tipo: "reto", titulo: t } : { tipo: "yaNoExiste" };
      }
      // El método puede haberse borrado (titular rechazado, IBAN desligado): de quién era lo dice
      // el `userId` que guardó la propia fila, no la fila del método.
      case "PAYMENT_METHOD":
      case "WITHDRAWAL": {
        const u = userIdDe(f.metadata);
        if (!u) return { tipo: "yaNoExiste" };
        return { tipo: f.targetType === "WITHDRAWAL" ? "cobro" : "metodo", quien: persona(u) };
      }
      case "EXPORT":
        return { tipo: "export", cual: id ?? "" };
      default:
        return { tipo: "yaNoExiste" };
    }
  };

  return {
    items: pagina.map((f) => ({
      id: f.id,
      createdAt: f.createdAt,
      accion: esAccion(f.action) ? f.action : null,
      quien: f.actorId ? persona(f.actorId) : { tipo: "sistema" },
      objeto: objetoDe(f),
    })),
    proximoCursor:
      hayMas && ultima
        ? codificarCursorTiempo({ creadoMs: ultima.createdAt.getTime(), id: ultima.id })
        : null,
  };
}

/** El equipo, para el filtro «quién»: las cuentas con rol de panel que siguen existiendo. */
export async function equipoDelPanel(db: PrismaClient): Promise<{ id: string; handle: string }[]> {
  const filas = await db.user.findMany({
    where: { role: { in: ["ADMIN", "MODERATOR"] }, deletedAt: null },
    orderBy: { username: "asc" },
    select: { id: true, username: true },
  });
  return filas.map((f) => ({ id: f.id, handle: f.username }));
}
