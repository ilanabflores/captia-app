import Link from "next/link";
import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { buscarEmpresas } from "@/lib/empresas";
import { limitar } from "@/lib/rate-limit";
import { contextoMemoria, validarEntrada } from "@/lib/plataforma";
import { NOMBRES_REDES, telefono } from "@/components/ui";
import { vigilarEmpresa } from "../../empresas/acciones";
import { Cabecera } from "../Cabecera";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const host = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** Ficha de una empresa buscada (todavía sin seguir): lo que sabemos de las fuentes abiertas y, si se pide, lo que dice su web ahora mismo. */
export default async function FichaEmpresa({ searchParams }: { searchParams: Promise<{ q?: string; n?: string; leer?: string; error?: string }> }) {
  const org = await orgActual();
  if (!org) redirect("/login");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const n = (sp.n ?? "").trim().slice(0, 120);
  if (q.length < 2) redirect("/dashboard/plataforma/buscar");
  const r = await buscarEmpresas(q, 300);
  const m = r.marcas.find((x) => x.nombre === n) ?? r.marcas[0];
  if (!m) redirect(`/dashboard/plataforma/buscar?q=${encodeURIComponent(q)}`);
  const redes = Object.entries(m.redes);
  const yo = `/dashboard/plataforma/empresa?q=${encodeURIComponent(q)}&n=${encodeURIComponent(m.nombre)}`;

  // Lectura en vivo de su web (solo si la pide la persona; respeta robots.txt y no esquiva bloqueos)
  let lectura: { ok: true; item: Record<string, any> } | { ok: false; motivo: string } | null = null;
  if (sp.leer === "1" && m.web) {
    if (!limitar(`leer-ficha:${org}`, 30, 3_600_000)) lectura = { ok: false, motivo: "Demasiadas lecturas esta hora. Prueba más tarde." };
    else {
      try {
        const { actor, input } = validarEntrada("web-scraper", { url: m.web, formatos: ["contacto"] });
        const { ctx, items } = contextoMemoria(input, 1);
        await actor.run(ctx);
        lectura = items[0] ? { ok: true, item: items[0] } : { ok: false, motivo: "No se obtuvo contenido." };
      } catch (e) {
        lectura = { ok: false, motivo: (e as Error).message };
      }
    }
  }
  const meta = lectura?.ok ? (lectura.item.metadata ?? {}) : {};
  const contacto = lectura?.ok ? (lectura.item.contacto ?? {}) : {};
  // Redes para guardar al seguir: las conocidas por OpenStreetMap más las que acabe de leer en su web
  const redesAlSeguir: Record<string, string> = { ...m.redes, ...((contacto.redes as Record<string, string> | undefined) ?? {}) };

  return (
    <>
      <Cabecera migas={[{ texto: "Buscar una empresa", href: `/dashboard/plataforma/buscar?q=${encodeURIComponent(q)}` }, { texto: m.nombre }]} />
      {sp.error && <p className="error-msg">{sp.error}</p>}
      <div className="pf-res" style={{ background: "#fff", border: "1px solid var(--borde)", borderRadius: 16, marginBottom: 16 }}>
        <span className="fav" style={{ width: 44, height: 44, fontSize: 18 }}>{m.nombre.charAt(0).toUpperCase()}</span>
        <div className="cuerpo">
          <p className="t" style={{ fontSize: 24, fontWeight: 600 }}>{m.nombre}</p>
          <p className="u">{m.actividad.toLowerCase()} · {m.locales.length} {m.locales.length === 1 ? "local" : "locales"} en Madrid</p>
          <p className="d">{m.web ? <a href={m.web} target="_blank" rel="noopener noreferrer">{host(m.web)} ↗</a> : <span className="tenue">Todavía no conocemos su web</span>}</p>
        </div>
        <div className="acc" style={{ minWidth: 230 }}>
          <form action={vigilarEmpresa}>
            <input type="hidden" name="q" value={q} /><input type="hidden" name="nombre" value={m.nombre} />
            <input type="hidden" name="volverA" value={yo} /><input type="hidden" name="actividad" value={m.actividad.slice(0, 60)} />
            {Object.entries(redesAlSeguir).map(([red, url]) => <input key={red} type="hidden" name="red" value={`${red}|${url}`} />)}
            {m.web ? <input type="hidden" name="web" value={m.web} /> : <input name="web" placeholder="Pega su web: inesdi.com" aria-label={`Web de ${m.nombre}`} required autoComplete="off" style={{ marginBottom: 6 }} />}
            <button className="pf-boton primario" style={{ width: "100%", justifyContent: "center" }}>Seguir esta empresa</button>
          </form>
          <p className="tenue pequeno" style={{ margin: 0 }}>Captia leerá su web cada semana y te avisará de cambios.</p>
        </div>
      </div>

      <div className="pf-panel">
        <div className="cab"><b>Lo que sabemos</b><span className="tenue pequeno">Censo de Madrid y OpenStreetMap</span></div>
        <dl className="ficha" style={{ padding: "14px 16px" }}>
          <dt>Web</dt><dd>{m.web ? <a href={m.web} target="_blank" rel="noopener noreferrer">{host(m.web)}</a> : <span className="tenue">—</span>}</dd>
          <dt>Teléfono</dt><dd>{m.telefonos.length ? m.telefonos.slice(0, 3).map((t, k) => <span key={t}>{k > 0 && " · "}<a href={`tel:${t}`}>{telefono(t)}</a></span>) : <span className="tenue">—</span>}</dd>
          <dt>Redes</dt><dd>{redes.length ? redes.map(([red, url]) => <a key={red} className="chip" href={url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 6 }}>{NOMBRES_REDES[red] ?? red}</a>) : <span className="tenue">—</span>}</dd>
        </dl>
      </div>

      {m.web && (
        <div className="pf-panel">
          <div className="cab">
            <b>Lo que dice su web ahora mismo</b>
            {!lectura && <Link className="pf-boton pequeno" href={`${yo}&leer=1`}>Leer su web ahora</Link>}
          </div>
          {!lectura ? <p className="vacio">Captia lee su portada en unos segundos: descripción, teléfono, email y redes. Respeta robots.txt y no esquiva bloqueos.</p> : !lectura.ok ? (
            <p className="vacio">No se pudo leer: {lectura.motivo}. {/403|bloque|robots/i.test(lectura.motivo) ? "Su web bloquea a los programas automáticos y Captia respeta ese bloqueo." : ""}</p>
          ) : (
            <dl className="ficha" style={{ padding: "14px 16px" }}>
              <dt>Título</dt><dd>{meta.titulo ?? meta.title ?? <span className="tenue">—</span>}</dd>
              <dt>Descripción</dt><dd>{meta.descripcion ?? meta.description ?? <span className="tenue">no publica descripción</span>}</dd>
              <dt>Teléfono</dt><dd>{contacto.telefonos?.length ? contacto.telefonos.map((t: string) => telefono(t)).join(" · ") : <span className="tenue">no publicado</span>}</dd>
              <dt>Email</dt><dd>{contacto.emails?.length ? contacto.emails.join(" · ") : <span className="tenue">no publicado</span>}</dd>
              <dt>Redes</dt><dd>{contacto.redes && Object.keys(contacto.redes).length ? Object.entries(contacto.redes as Record<string, string>).map(([red, url]) => <a key={red} className="chip" href={url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 6 }}>{NOMBRES_REDES[red] ?? red}</a>) : <span className="tenue">no detectadas</span>}</dd>
            </dl>
          )}
        </div>
      )}

      <details className="pf-panel" open={m.locales.length <= 5}>
        <summary className="cab" style={{ cursor: "pointer" }}><b>Locales en Madrid ({m.locales.length})</b></summary>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Dirección</th><th>Distrito</th><th>Teléfono</th></tr></thead>
            <tbody>{m.locales.map((l) => (
              <tr key={l.idLocal}><td>{l.direccion}{l.lat != null && <> · <a href={`https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lon}#map=18/${l.lat}/${l.lon}`} target="_blank" rel="noopener noreferrer">mapa ↗</a></>}</td><td>{l.distrito.toLowerCase()}</td><td>{l.telefonos[0] ? telefono(l.telefonos[0]) : <span className="tenue">—</span>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </>
  );
}
