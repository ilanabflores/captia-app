import Link from "next/link";
import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../worker/actors";
import { listarRuns } from "@/lib/plataforma";
import { withOrg } from "@/lib/db";
import { estadoWorker } from "@/lib/monitoreo";
import { Refrescar } from "@/components/Refrescar";
import { TablaRuns } from "./TablaRuns";
import { fecha } from "@/components/ui";

export const dynamic = "force-dynamic";

const ICONO: Record<string, string> = { "web-scraper": "▤", "web-crawler": "⌬", "web-map": "⁘", "empresas-madrid": "⌕", "censo-madrid": "▦", "enriquecer-censo": "✦", "perfiles-redes": "◎" };

export default async function Resumen() {
  const org = await orgActual();
  if (!org) redirect("/login");
  const runs = await listarRuns(org, 8);
  const worker = await estadoWorker();
  const k = await withOrg(org, async (c) => (await c.query(
    `SELECT (SELECT count(*)::int FROM saas_runs WHERE creado_en > now() - interval '30 days') AS runs,
            (SELECT count(*)::int FROM saas_dataset_items WHERE creado_en > now() - interval '30 days') AS items,
            (SELECT count(*)::int FROM saas_competidores) AS competidores,
            (SELECT count(*)::int FROM saas_programaciones WHERE activa) AS programaciones`
  )).rows[0]);
  return (
    <>
      <Refrescar activo={runs.some((r) => r.estado === "QUEUED" || r.estado === "RUNNING" || r.estado === "ABORTING")} />
      <div className="pf-titulo"><h1>Plataforma de scraping</h1><p>Busca empresas, lee webs, redes y reseñas, y programa seguimientos. Todo por pantalla o por API.</p></div>
      <div className="pf-entrada" style={{ marginBottom: 22 }}>
        <form action="/dashboard/plataforma/buscar" method="get">
          <div className="cuerpo"><input className="grande" name="q" placeholder="Busca una empresa: zara, Hola Coffee, Mercadona…" aria-label="Buscar una empresa" minLength={2} maxLength={80} required autoComplete="off" /></div>
          <div className="pie"><span className="tenue pequeno">Censo oficial de Madrid + OpenStreetMap</span><button className="pf-boton primario">Buscar</button></div>
        </form>
      </div>
      <div className="pf-kpis">
        <div className="pf-kpi"><small>Ejecuciones (30 días)</small><div className="n">{k.runs.toLocaleString("es-ES")}</div></div>
        <div className="pf-kpi"><small>Resultados guardados (30 días)</small><div className="n">{k.items.toLocaleString("es-ES")}</div></div>
        <div className="pf-kpi"><small>Competidores vigilados</small><div className="n">{k.competidores.toLocaleString("es-ES")}</div></div>
        <div className="pf-kpi"><small>Programaciones activas</small><div className="n">{k.programaciones.toLocaleString("es-ES")}</div></div>
      </div>
      <h2 className="titulo-seccion">Estado del worker</h2>
      <div className="tarjeta" style={{ marginBottom: 22 }}>
        {worker.ultimoLatido ? (
          <p style={{ margin: 0 }}>
            <span className={worker.atascado ? "chip cambio" : "chip"} style={{ marginRight: 8 }}>{worker.atascado ? "⚠ sin responder" : "● en marcha"}</span>
            Última señal de vida: {fecha(worker.ultimoLatido)} ({worker.minutosSinResponder} min) · {worker.ultimoCiclo} ciclos completados desde que arrancó
          </p>
        ) : (
          <p style={{ margin: 0 }}><span className="chip cambio" style={{ marginRight: 8 }}>⚠ sin responder</span>El worker nunca ha dado señales de vida en este servidor.</p>
        )}
      </div>
      <h2 className="titulo-seccion">Herramientas</h2>
      <div className="pf-grid">
        <Link className="pf-tarjeta-actor" href="/dashboard/plataforma/buscar"><b>⌕ Buscar una empresa</b><p>Escribe un nombre y obtén sus locales, web, teléfono y redes. Pulsa «Vigilar» para seguirla.</p></Link>
        {Object.values(ACTORS).filter((a) => a.slug !== "empresas-madrid").map((a) => (
          <Link className="pf-tarjeta-actor" key={a.slug} href={`/dashboard/plataforma/${a.slug}`}><b>{ICONO[a.slug] ?? "•"} {a.nombre}</b><p>{a.descripcion.length > 130 ? a.descripcion.slice(0, 127) + "…" : a.descripcion}</p></Link>
        ))}
        <Link className="pf-tarjeta-actor" href="/dashboard/plataforma/resenas"><b>★ Reseñas de Google</b><p>Valoración y reseñas en vivo con la API oficial de Google Places.</p></Link>
      </div>
      <div className="pf-resultados-cab"><h2 style={{ fontSize: 18 }}>Actividad reciente</h2><Link href="/dashboard/plataforma/actividad" className="pf-boton pequeno">Ver toda la actividad</Link></div>
      <TablaRuns runs={runs} />
    </>
  );
}
