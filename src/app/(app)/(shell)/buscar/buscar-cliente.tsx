"use client";

import { Enlace } from "@/components/enlace";
import { useEffect, useMemo, useRef, useState } from "react";

import { useTextos } from "@/components/textos-provider";
import { Avatar } from "@/components/ui/avatar";
import { PildoraCategoria } from "@/components/ui/pildora";
import { PildoraFiltro } from "@/components/ui/pildora-filtro";
import { getJson } from "@/lib/cliente-http";
import {
  conHandleSecundario,
  HandleUsuario,
  NombreUsuario,
  textoNombre,
} from "@/components/ui/identidad-usuario";
import { fraseDeError, motivoDeError } from "@/lib/mensajes-error";
import type { PaginaBusqueda, RetoBusqueda, UsuarioBusqueda } from "@/server/services/buscar";
import { nombreDeCategoria } from "@/textos/categoria";

import { CATEGORIAS } from "../retos/retos-datos";
import { consultaValida, hrefCategoria, type TipoBusqueda, urlBuscar } from "./buscar-logica";

/** La `deadline` de un reto llega como string en el JSON de la respuesta. */
type RetoItem = Omit<RetoBusqueda, "deadline"> & { deadline: string };
type Item = UsuarioBusqueda | RetoItem;
type Tab = TipoBusqueda | "categorias";
/** Resultados + la CLAVE de la búsqueda a la que pertenecen (para mostrarlos solo si siguen frescos). */
interface Resultado {
  clave: string;
  items: Item[];
  cursor: string | null;
}

const DEBOUNCE_MS = 300;

/** Clave que identifica una búsqueda; "" = no hay que buscar (categorías o consulta corta). */
function claveDe(tab: Tab, q: string): string {
  return tab === "categorias" || !consultaValida(q) ? "" : `${tab}:${q.trim()}`;
}

/**
 * BUSCADOR (isla cliente) de /buscar. Pestañas Usuarios | Retos | Categorías. El input BUSCA con
 * DEBOUNCE desde 2 caracteres (misma cota que el endpoint). "Cargar más" pagina por KEYSET
 * (proximoCursor de A2). La pestaña Categorías NO consulta: enlaza a /retos filtrado. Un INVITADO puede
 * buscar; actuar sobre un resultado pasa por el gate existente. Guarda anti-carrera (`peticionRef`):
 * solo la última respuesta manda; y los resultados se muestran solo si su CLAVE == la búsqueda actual.
 */
export function BuscarCliente({
  qInicial = "",
  tipoInicial = "usuarios",
}: {
  qInicial?: string;
  tipoInicial?: Tab;
}) {
  const t = useTextos("buscar");
  const tc = useTextos("categorias");
  const te = useTextos("errorComun");
  const frasesDeError = useMemo(
    () => ({
      limite: te("limite"),
      ocupado: te("ocupado"),
      validacion: t("minimo"),
      generico: t("errorGenerico"),
    }),
    [t, te],
  );
  const [q, setQ] = useState(qInicial);
  const [tab, setTab] = useState<Tab>(tipoInicial);
  const [res, setRes] = useState<Resultado>({ clave: "", items: [], cursor: null });
  const [estado, setEstado] = useState<"idle" | "buscando" | "cargando" | "error">("idle");
  const [error, setError] = useState("");
  const peticionRef = useRef(0);

  const claveActual = claveDe(tab, q);

  // Búsqueda con DEBOUNCE. El efecto NO hace setState síncrono: solo programa el fetch, cuyo callback
  // (asíncrono) actualiza el estado. Se re-arma en cada cambio de `q`/`tab` (cleanup cancela el previo).
  useEffect(() => {
    if (!claveActual) return;
    const termino = q.trim();
    const tipo = tab as TipoBusqueda;
    const id = ++peticionRef.current;
    const temporizador = setTimeout(async () => {
      setEstado("buscando");
      try {
        const r = await getJson<PaginaBusqueda<Item>>(urlBuscar({ q: termino, tipo }));
        if (id !== peticionRef.current) return; // llegó tarde -> se descarta
        if (!r.ok) {
          setError(fraseDeError(motivoDeError(r.status, r.code), frasesDeError));
          setEstado("error");
          return;
        }
        setRes({ clave: claveActual, items: r.data.items, cursor: r.data.proximoCursor });
        setEstado("idle");
      } catch {
        if (id !== peticionRef.current) return;
        setError(t("sinConexion"));
        setEstado("error");
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(temporizador);
  }, [q, tab, claveActual, t, frasesDeError]);

  async function cargarMas(): Promise<void> {
    if (!res.cursor) return;
    const id = ++peticionRef.current;
    setEstado("cargando");
    try {
      const r = await getJson<PaginaBusqueda<Item>>(
        urlBuscar({ q: q.trim(), tipo: tab as TipoBusqueda, cursor: res.cursor }),
      );
      if (id !== peticionRef.current) return;
      if (!r.ok) {
        setError(fraseDeError(motivoDeError(r.status, r.code), frasesDeError));
        setEstado("error");
        return;
      }
      setRes((prev) => ({
        clave: prev.clave,
        items: [...prev.items, ...r.data.items],
        cursor: r.data.proximoCursor,
      }));
      setEstado("idle");
    } catch {
      if (id !== peticionRef.current) return;
      setError(t("sinConexion"));
      setEstado("error");
    }
  }

  const cambiarTab = (t: Tab): void => {
    setTab(t);
    setError("");
  };
  const enCategorias = tab === "categorias";
  const frescos = res.clave === claveActual && claveActual !== "";

  return (
    <div className="space-y-6">
      {/* Pestañas (neutras, activo elevado — nunca el acento). `flex-wrap` (P5c2): en alemán las tres
          no caben a 320 px y la página se desplazaba en horizontal; ahora la tercera baja de línea. */}
      <div role="tablist" aria-label={t("tiposAria")} className="flex flex-wrap gap-2">
        <PildoraFiltro activo={tab === "usuarios"} onClick={() => cambiarTab("usuarios")}>
          {t("tab_usuarios")}
        </PildoraFiltro>
        <PildoraFiltro activo={tab === "retos"} onClick={() => cambiarTab("retos")}>
          {t("tab_retos")}
        </PildoraFiltro>
        <PildoraFiltro activo={tab === "categorias"} onClick={() => cambiarTab("categorias")}>
          {t("tab_categorias")}
        </PildoraFiltro>
      </div>

      {/* Input (oculto en Categorías, que no consulta). */}
      {!enCategorias ? (
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (error) setError("");
          }}
          placeholder={tab === "usuarios" ? t("placeholder_usuarios") : t("placeholder_retos")}
          aria-label={t("etiqueta")}
          autoComplete="off"
          className="min-h-[44px] w-full rounded-full border border-line bg-raised px-5 text-sm text-text placeholder:text-text-dim focus:border-text focus:outline-none"
        />
      ) : null}

      {/* CATEGORÍAS: chips que enlazan al feed de retos filtrado (reutiliza CATEGORIAS + /retos). */}
      {enCategorias ? (
        <div className="flex flex-wrap gap-2">
          {CATEGORIAS.map((c) => (
            <Enlace
              key={c.clave}
              href={hrefCategoria(c.clave)}
              className="inline-flex min-h-[44px] items-center rounded-full border border-line px-4 text-sm text-text-dim transition-colors duration-150 ease-mechanical hover:bg-raised hover:text-text"
            >
              {nombreDeCategoria(tc, c.clave)}
            </Enlace>
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-alarm">
          {error}
        </p>
      ) : !consultaValida(q) ? (
        <p className="text-sm text-text-dim">{t("minimo")}</p>
      ) : !frescos ? (
        <p className="text-sm text-text-dim">{t("buscando")}</p>
      ) : res.items.length === 0 ? (
        <p className="rounded-sm border border-line bg-surface/40 p-6 text-center text-sm text-text-dim">
          {t("sinResultados", { termino: q.trim() })}
        </p>
      ) : (
        <>
          <ul role="list" className="space-y-2">
            {tab === "usuarios"
              ? (res.items as UsuarioBusqueda[]).map((u) => (
                  <li key={u.id}>
                    <Enlace
                      href={`/u/${u.username ?? ""}`}
                      className="df-rise flex items-center gap-3 rounded-sm border border-line bg-surface/60 p-3 shadow-[var(--df-shadow-sm)] transition-colors duration-150 ease-mechanical hover:bg-surface"
                    >
                      <Avatar
                        nombre={textoNombre(u.displayName, u.username ?? "")}
                        imagen={u.image}
                        tamano="md"
                        puntos={u.puntos}
                      />
                      <span className="min-w-0">
                        <NombreUsuario
                          displayName={u.displayName}
                          username={u.username ?? ""}
                          prefijo={!conHandleSecundario(u.displayName)}
                          esVip={u.esVip}
                          colorNombre={u.colorNombre}
                          clase="block truncate font-semibold text-text"
                        />
                        {conHandleSecundario(u.displayName) ? (
                          <HandleUsuario
                            username={u.username ?? ""}
                            clase="block truncate text-sm text-text-dim"
                          />
                        ) : null}
                      </span>
                    </Enlace>
                  </li>
                ))
              : (res.items as RetoItem[]).map((r) => (
                  <li key={r.id}>
                    <Enlace
                      href={`/retos/${r.publicCode}-${r.slug}`}
                      className="df-rise flex flex-col gap-1 rounded-sm border border-line bg-surface/60 p-3 shadow-[var(--df-shadow-sm)] transition-colors duration-150 ease-mechanical hover:bg-surface"
                    >
                      <span className="truncate font-semibold text-text">{r.title}</span>
                      <span>
                        <PildoraCategoria>{nombreDeCategoria(tc, r.category)}</PildoraCategoria>
                      </span>
                    </Enlace>
                  </li>
                ))}
          </ul>

          {res.cursor ? (
            <button
              type="button"
              onClick={cargarMas}
              disabled={estado === "cargando"}
              className="mx-auto block min-h-[44px] rounded-full border border-line px-5 text-sm text-text-dim transition-colors duration-150 ease-mechanical hover:bg-raised hover:text-text disabled:opacity-60"
            >
              {estado === "cargando" ? t("cargando") : t("cargarMas")}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
