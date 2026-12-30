import Link from "next/link";
import { buscarEmpresas, type Marca } from "@/lib/empresas";
import { analizarPerfil } from "@/lib/redes";
import { ATRIBUCION } from "@/lib/censo";
import { ATRIBUCION_OSM } from "@/lib/osm-import";
import { NOMBRES_REDES, telefono } from "@/components/ui";
import { Cabecera } from "../Cabecera";

export const dynamic = "force-dynamic";

const host = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "");

export default async function BuscarEmpresa({ searchParams }: { searchParams: Promise<{ q?: string; vista?: string; error?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const json = sp.vista === "json";
  const r = q.length >= 2 ? await buscarEmpresas(q) : null;
  const curl = `curl "$CAPTIA_URL/api/v1/empresas?q=${encodeURIComponent(q || "zara")}" \\\n  -H "Authorization: Bearer cap_…"`;
  const filas = (r?.marcas ?? []).flatMap((m) => [{ m, red: null as null | { red: string; url: string } }, ...Object.entries(m.redes).map(([red, url]) => ({ m, red: { red, url } }))]);
  let n = 0;
  return (
    <>
      <Cabecera migas={[{ texto: "Buscar una empresa" }]} />
      <div className="pf-titulo"><h1>Busca una empresa de Madrid</h1><p>Escribe su nombre y obtén sus locales, su web, su teléfono y sus redes. Después puedes leer su web o seguirla.</p></div>
      <div className="pf-entrada">
        <form method="get">
          <div className="cuerpo"><input className="grande" name="q" defaultValue={q} placeholder="zara, Hola Coffee, Mercadona…" aria-label="Nombre de la empresa" minLength={2} maxLength={80} required autoFocus autoComplete="off" /></div>
          <div className="pie">
            <div className="izq">
              <details><summary className="pf-boton pequeno" style={{ listStyle: "none" }}>{"</>"} Código</summary><pre className="pf-codigo" style={{ position: "absolute", zIndex: 5, maxWidth: 520 }}>{curl}</pre></details>
            </div>
            <button className="pf-boton primario">Buscar</button>
          </div>
        </form>
      </div>
      {sp.error && <p className="error-msg">{sp.error}</p>}
      {q.length >= 2 && r && (
        <>
          <div className="pf-resultados-cab">
            <div>
              <h2>Resultados <small>({filas.length})</small></h2>
              <p>{r.total.toLocaleString("es-ES")} {r.total === 1 ? "local" : "locales"} en {r.marcas.length} {r.marcas.length === 1 ? "marca" : "marcas"}{r.recortado && " · hay más: afina la búsqueda"}. Fuentes: Ayuntamiento de Madrid (CC BY 4.0) y OpenStreetMap (ODbL).</p>
            </div>
            <div className="pf-toggle">
              <Link href={`?q=${encodeURIComponent(q)}`} className={json ? "" : "activo"}>Resultados</Link>
              <Link href={`?q=${encodeURIComponent(q)}&vista=json`} className={json ? "activo" : ""}>JSON</Link>
            </div>
          </div>
          {json ? (
            <div className="pf-panel"><pre>{JSON.stringify({ success: true, fuentes: [ATRIBUCION, ATRIBUCION_OSM], total: r.total, recortado: r.recortado, data: r.marcas.map(({ locales, ...m }) => ({ ...m, locales: locales.length })) }, null, 2)}</pre></div>
          ) : r.marcas.length === 0 ? (
            <p className="tenue">No encontramos ningún local abierto con «{q}» en el censo de Madrid. Si la empresa es de fuera de Madrid, añádela con su web desde <Link href="/dashboard">Empresas que sigues</Link>.</p>
          ) : (
            <div className="pf-lista">
              {filas.map(({ m, red }, k) => red ? <FilaRed key={k} m={m} red={red.red} url={red.url} n={++n} /> : <FilaMarca key={k} m={m} q={q} n={++n} />)}
            </div>
          )}
        </>
      )}
    </>
  );
}

function FilaMarca({ m, q, n }: { m: Marca; q: string; n: number }) {
  const redes = Object.entries(m.redes);
  return (
    <div className="pf-res">
      <span className="fav">{m.nombre.charAt(0).toUpperCase()}</span>
      <div className="cuerpo">
        <p className="t"><em>#{n}</em><Link href={`/dashboard/plataforma/empresa?q=${encodeURIComponent(q)}&n=${encodeURIComponent(m.nombre)}`}>{m.nombre}</Link></p>
        <p className="u">{m.web ? <a href={m.web} target="_blank" rel="noopener noreferrer">{host(m.web)}</a> : "sin web conocida · pégala a la derecha para poder seguirla"}</p>
        <p className="d">{m.locales.length} {m.locales.length === 1 ? "local" : "locales"} en Madrid · {m.actividad.toLowerCase()}{m.telefonos.length > 0 && <> · {m.telefonos.slice(0, 2).map((t, i) => <span key={t}>{i > 0 && ", "}<a href={`tel:${t}`}>{telefono(t)}</a></span>)}</>}{redes.length > 0 && ` · ${redes.length} ${redes.length === 1 ? "red" : "redes"}`}</p>
        <details>
          <summary>Ver los {m.locales.length} {m.locales.length === 1 ? "local" : "locales"}</summary>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Dirección</th><th>Distrito</th><th>Teléfono</th><th>Datos</th></tr></thead>
              <tbody>
                {m.locales.map((l) => (
                  <tr key={l.idLocal}>
                    <td>{l.direccion}{l.lat != null && <> · <a href={`https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lon}#map=18/${l.lat}/${l.lon}`} target="_blank" rel="noopener noreferrer">mapa ↗</a></>}</td>
                    <td>{l.distrito.toLowerCase()}</td>
                    <td>{l.telefonos[0] ? telefono(l.telefonos[0]) : <span className="tenue">—</span>}</td>
                    <td className="tenue">{l.cruce ? <a href={l.cruce.osm} target="_blank" rel="noopener noreferrer">OpenStreetMap · {l.cruce.confianza}</a> : "solo censo"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
      <div className="acc">
        <Link className="pf-boton primario pequeno" href={`/dashboard/plataforma/empresa?q=${encodeURIComponent(q)}&n=${encodeURIComponent(m.nombre)}`} style={{ justifyContent: "center" }}>Ver ficha</Link>
      </div>
    </div>
  );
}

function FilaRed({ m, red, url, n }: { m: Marca; red: string; url: string; n: number }) {
  const p = analizarPerfil(url);
  return (
    <div className="pf-res sub">
      <span className="fav red">{(NOMBRES_REDES[red] ?? red).charAt(0)}</span>
      <div className="cuerpo">
        <p className="t"><em>#{n}</em>{m.nombre}{p ? ` (@${p.usuario})` : ""} · {NOMBRES_REDES[red] ?? red}</p>
        <p className="u"><a href={url} target="_blank" rel="noopener noreferrer">{host(url)}</a></p>
      </div>
      <div className="acc">
        {(red === "youtube" || red === "instagram") && <Link className="pf-boton pequeno" href={`/dashboard/plataforma/perfiles-redes?urls=${encodeURIComponent(url)}`}>Métricas</Link>}
      </div>
    </div>
  );
}
