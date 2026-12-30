import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../../../worker/actors";
import { leerItems, leerRun } from "@/lib/plataforma";
import { Refrescar } from "@/components/Refrescar";
import { Cabecera, EstadoRun, duracion } from "../../Cabecera";
import { pararRun } from "../../acciones";

export const dynamic = "force-dynamic";

export default async function PaginaRun({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ vista?: string }> }) {
  const org = await orgActual();
  if (!org) redirect("/login");
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const run = await leerRun(org, id);
  if (!run) notFound();
  const { items, total } = run.dataset_id ? await leerItems(org, run.dataset_id, 0, 10) : { items: [], total: 0 };
  const activo = run.estado === "QUEUED" || run.estado === "RUNNING" || run.estado === "ABORTING";
  const actor = ACTORS[run.actor];
  const markdown = typeof (items[0] as Record<string, unknown> | undefined)?.markdown === "string" ? ((items[0] as Record<string, unknown>).markdown as string) : null;
  const vista = (await searchParams).vista === "json" || !markdown ? "json" : "markdown";
  const base = `/dashboard/plataforma/runs/${run.id}`;
  return (
    <>
      <Refrescar activo={activo} />
      <Cabecera migas={[{ texto: actor?.nombre ?? run.actor, href: `/dashboard/plataforma/${run.actor}` }, { texto: `Ejecución ${run.id.slice(0, 8)}` }]} />
      <div className="pf-resumen">
        <div><small>Actor</small><div className="v">{actor?.nombre ?? run.actor}</div></div>
        <div><small>Estado</small><div className="v"><EstadoRun estado={run.estado} /></div></div>
      </div>
      <div className="pf-kpis">
        <div className="pf-kpi"><small>Resultados</small><div className="n">{total}</div></div>
        <div className="pf-kpi"><small>Páginas leídas</small><div className="n">{run.stats.paginas ?? 0}{run.stats.fallos ? <small className="tenue"> · {run.stats.fallos} con fallo</small> : null}</div></div>
        <div className="pf-kpi"><small>Duración</small><div className="n">{duracion(run.inicio, run.fin)}</div></div>
        <div className="pf-kpi"><small>Origen</small><div className="n" style={{ fontSize: 20 }}>{run.origen}</div></div>
      </div>
      {run.error && <p className="error-msg">{run.error}</p>}
      <div className="pf-resultados-cab">
        <div className="pf-toggle">
          {markdown && <Link href={`${base}?vista=markdown`} className={vista === "markdown" ? "activo" : ""}>Markdown</Link>}
          <Link href={`${base}?vista=json`} className={vista === "json" ? "activo" : ""}>JSON</Link>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {run.dataset_id && total > 0 && (<><a className="pf-boton pequeno" href={`/api/exportar/dataset/${run.dataset_id}?format=json`}>⬇ JSON</a><a className="pf-boton pequeno" href={`/api/exportar/dataset/${run.dataset_id}?format=csv`}>⬇ CSV (Excel)</a></>)}
          {(run.estado === "QUEUED" || run.estado === "RUNNING") && <form action={pararRun}><input type="hidden" name="id" value={run.id} /><button className="pf-boton pequeno">Detener</button></form>}
        </div>
      </div>
      <div className="pf-panel">
        {items.length === 0 ? <p className="vacio">{activo ? "Esperando resultados…" : "Sin resultados."}</p> : vista === "markdown" && markdown ? (
          <pre style={{ whiteSpace: "pre-wrap" }}>{markdown}</pre>
        ) : (
          <pre>{JSON.stringify(items, (_k, v) => (typeof v === "string" && v.length > 400 ? v.slice(0, 400) + "…" : v), 2)}</pre>
        )}
        {total > 10 && <p className="vacio" style={{ borderTop: "1px solid #f0eef7" }}>Se muestran 10 de {total}. Descarga el conjunto completo arriba.</p>}
      </div>
      <details className="pf-panel"><summary className="cab" style={{ cursor: "pointer" }}>Entrada</summary><pre>{JSON.stringify(run.input, null, 2)}</pre></details>
      <details className="pf-panel"><summary className="cab" style={{ cursor: "pointer" }}>Registro</summary><pre>{run.log || "—"}</pre></details>
    </>
  );
}
