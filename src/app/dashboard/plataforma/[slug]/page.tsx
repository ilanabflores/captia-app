import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../../worker/actors";
import { Cabecera } from "../Cabecera";
import { CamposActor } from "../CamposActor";
import { lanzarActor } from "../acciones";

export default async function PaginaActor({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await orgActual())) redirect("/login");
  const { slug } = await params;
  const actor = ACTORS[slug];
  if (!actor) notFound();
  const { error, ...valores } = await searchParams;
  // Valores que vienen de otra pantalla (p. ej. «Leer web» desde el buscador): solo los campos que el Actor declara
  const previos: Record<string, string> = {};
  for (const c of actor.campos) if (typeof valores[c.nombre] === "string") previos[c.nombre] = valores[c.nombre]!.slice(0, 2000);
  if (valores.urls && actor.campos.some((c) => c.nombre === "urls")) previos.urls = valores.urls.slice(0, 2000);
  const curl = `curl -X POST $CAPTIA_URL/api/v1/actors/${actor.slug}/runs \\\n  -H "Authorization: Bearer cap_…" -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(actor.ejemplo)}'`;
  return (
    <>
      <Cabecera migas={[{ texto: actor.nombre }]} />
      <div className="pf-titulo"><h1>{actor.nombre}</h1><p>{actor.descripcion}</p></div>
      {error && <p className="error-msg">{error}</p>}
      <form action={lanzarActor}>
        <input type="hidden" name="actor" value={actor.slug} />
        <div className="pf-entrada">
          <CamposActor actor={actor} valores={previos} estilo="playground" />
          <div className="pie">
            <div className="izq">
              <details><summary className="pf-boton pequeno" style={{ listStyle: "none" }}>{"</>"} Código</summary><pre className="pf-codigo" style={{ position: "absolute", zIndex: 5, maxWidth: 560 }}>{curl}</pre></details>
              <Link className="pf-boton pequeno" href={`/dashboard/plataforma/programaciones/nueva?actor=${actor.slug}`}>Programar…</Link>
            </div>
            <button className="pf-boton primario">Lanzar</button>
          </div>
        </div>
      </form>
      <p className="tenue pequeno" style={{ textAlign: "center" }}>El run se ejecuta en segundo plano y verás el resultado en cuanto termine. Por API: <code>POST /api/v1/actors/{actor.slug}/runs</code>.</p>
    </>
  );
}
