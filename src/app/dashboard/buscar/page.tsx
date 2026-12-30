import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, orgActual } from "@/auth";
import { withOrg } from "@/lib/db";
import { limitar } from "@/lib/rate-limit";
import { claveWeb } from "@/lib/competidores";
import { buscarNegocios, ErrorBusqueda, type Negocio } from "@/lib/places";
import { buscarPorNombre, enCache, recolectarConCache, SECTORES, ZONAS, type Empresa } from "@/lib/osm";
import { telefono } from "@/components/ui";
import { anadirCompetidor, vigilarVarias, salir } from "../acciones";

type Params = { nombre?: string; q?: string; sector?: string; zona?: string; sinweb?: string };

export default async function Buscar({ searchParams }: { searchParams: Promise<Params> }) {
  const orgId = await orgActual();
  if (!orgId) redirect("/login");
  const session = await auth();
  const sp = await searchParams;
  const nombre = String(sp.nombre ?? "").trim().slice(0, 80);
  const q = String(sp.q ?? "").trim().slice(0, 200);
  const sector = sp.sector && sp.sector in SECTORES ? sp.sector : "";
  const zona = sp.zona && sp.zona in ZONAS ? sp.zona : "sol";
  const verSinWeb = sp.sinweb === "1";

  let porNombre: Empresa[] = [];
  if (nombre) {
    if (!limitar(`nombre:${orgId}`, 30, 60 * 60 * 1000)) {
      porNombre = [];
    } else {
      porNombre = await buscarPorNombre(nombre);
    }
  }

  let errorZona = "";
  let empresas: Empresa[] = [];
  if (sector) {
    if (!enCache(sector, zona) && !limitar(`osm:${orgId}`, 10, 60 * 60 * 1000)) {
      errorZona = "Has hecho muchas búsquedas en la última hora. Prueba más tarde.";
    } else {
      try {
        empresas = await recolectarConCache(sector, zona);
      } catch (e) {
        errorZona = (e as Error).message;
      }
    }
  }

  const clave = process.env.GOOGLE_PLACES_API_KEY;
  let negocios: Negocio[] = [];
  let error = "";
  if (q && clave) {
    // Cada búsqueda consume cuota de Google: tope por organización
    if (!limitar(`places:${orgId}`, 30, 60 * 60 * 1000)) {
      error = "Has hecho muchas búsquedas en la última hora. Prueba más tarde.";
    } else {
      try {
        negocios = await buscarNegocios(q, clave);
      } catch (e) {
        if (!(e instanceof ErrorBusqueda)) throw e;
        error = e.message;
      }
    }
  }

  const vigiladas = new Map<string, string>();
  if (negocios.length || empresas.length || porNombre.length) {
    const rows = await withOrg(orgId, async (c) => (await c.query("SELECT id, web FROM saas_competidores")).rows);
    for (const r of rows) {
      try {
        vigiladas.set(claveWeb(r.web), r.id);
      } catch {
        /* sin web */
      }
    }
  }

  const conWeb = empresas.filter((e) => e.web && !e.soloRedes);
  const sinWeb = empresas.filter((e) => !e.web || e.soloRedes);
  const lista = verSinWeb ? empresas : conWeb;
  const nuevas = conWeb.filter((e) => !vigiladas.has(claveWeb(e.web!)));
  const yaVigiladas = conWeb.length - nuevas.length;
  const base = `/dashboard/buscar?sector=${sector}&zona=${zona}`;

  return (
    <>
      <Link href="/dashboard" className="volver">← Empresas que sigues</Link>

      <section className="hero compacto">
        <h1>Encuentra empresas reales para vigilar</h1>
        <p>Elige un sector y un barrio de Madrid. Datos abiertos de OpenStreetMap, sin inventar nada.</p>
        <form className="buscador" action="/dashboard/buscar">
          <select name="sector" defaultValue={sector} required aria-label="Sector">
            <option value="" disabled>Sector…</option>
            {Object.entries(SECTORES).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
          </select>
          <select name="zona" defaultValue={zona} aria-label="Zona">
            {Object.entries(ZONAS).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
          </select>
          <button className="primario">Buscar empresas</button>
        </form>
        <form className="buscador" action="/dashboard/buscar" style={{ marginTop: 10 }}>
          <input name="nombre" defaultValue={nombre} placeholder="…o escribe el nombre: Zara, Hola Coffee" aria-label="Nombre de la empresa" maxLength={80} />
          <button className="primario">Buscar por nombre</button>
        </form>
      </section>

      {errorZona && <p className="error-msg">{errorZona}</p>}

      {nombre && (
        <section>
          <h2 className="titulo-seccion">Resultados para «{nombre}»</h2>
          {porNombre.length > 0 && porNombre.every((e) => !e.web) ? (
            <div className="tarjeta vacio">Encontramos {porNombre.length} sitios llamados «{nombre}» en OpenStreetMap, pero ninguno tiene web registrada. Escribe su dirección completa (por ejemplo hola.coffee) en el buscador de la portada.</div>
          ) : porNombre.length === 0 ? (
            <div className="tarjeta vacio">No encontramos «{nombre}» en OpenStreetMap ni una web con ese nombre. Prueba con otra escritura o escribe su dirección completa (por ejemplo hola.coffee) en el buscador de la portada.</div>
          ) : (
            <div className="tabla-scroll">
              <table>
                <thead><tr><th>Empresa</th><th>Web</th><th>De dónde sale</th><th></th></tr></thead>
                <tbody>
                  {porNombre.filter((e) => e.web).map((e) => {
                    const ya = e.web ? vigiladas.get(claveWeb(e.web)) : undefined;
                    return (
                      <tr key={e.origen.id}>
                        <td><div className="empresa"><span className="avatar">{e.nombre.charAt(0).toUpperCase()}</span><div><b>{e.nombre}</b><small>{e.direccion ?? ""}</small></div></div></td>
                        <td>{e.web ? <a href={e.web} target="_blank" rel="noopener noreferrer">{claveWeb(e.web)}</a> : <span className="tenue">Sin web en OpenStreetMap</span>}</td>
                        <td className="tenue pequeno">{e.origen.fuente.startsWith("Dirección") ? "Dirección probable: compruébala antes de vigilar" : "OpenStreetMap"}</td>
                        <td style={{ textAlign: "right" }}>
                          {ya ? <Link href={`/dashboard/${ya}`} className="ver">Ya la vigilas →</Link> : e.web && !e.soloRedes ? (
                            <form action={anadirCompetidor}><input type="hidden" name="web" value={e.web} /><input type="hidden" name="nombre" value={e.nombre} /><button className="primario">Vigilar</button></form>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {porNombre.some((e) => !e.web) && <p className="tenue pequeno" style={{ padding: "10px 16px", margin: 0 }}>Hay además {porNombre.filter((e) => !e.web).length} sitios con ese nombre sin web registrada en OpenStreetMap (sucursales y tiendas sueltas). No se pueden vigilar sin una web.</p>}
            </div>
          )}
        </section>
      )}

      {!sector && !errorZona && !nombre && (
        <div className="pasos">
          <div className="tarjeta"><b>1 · Busca</b><p>Elige un sector (cafeterías, gimnasios, clínicas…) y un barrio. Te mostramos las empresas reales de la zona.</p></div>
          <div className="tarjeta"><b>2 · Vigila</b><p>Pulsa «Vigilar» en las que te interesen. Captia lee su web: contacto, redes, qué hacen y qué cambia.</p></div>
          <div className="tarjeta"><b>3 · Exporta</b><p>Descarga la lista a Excel o sigue los cambios desde tu dashboard.</p></div>
        </div>
      )}

      {sector && !errorZona && empresas.length === 0 && <div className="tarjeta vacio">OpenStreetMap no tiene empresas de «{SECTORES[sector].etiqueta}» en {ZONAS[zona].etiqueta}. Prueba otro barrio.</div>}

      {empresas.length > 0 && (
        <>
          <div className="cabecera-lista">
            <div>
              <h2 className="titulo-seccion" style={{ margin: 0 }}>{SECTORES[sector].etiqueta} · {ZONAS[zona].etiqueta}</h2>
              <p className="tenue pequeno" style={{ margin: "4px 0 0" }}>
                {empresas.length} empresas · {conWeb.length} con web propia{yaVigiladas > 0 && ` · ${yaVigiladas} ya vigiladas`}
                {sinWeb.length > 0 && (verSinWeb ? <> · <Link href={base}>Ocultar las {sinWeb.length} sin web</Link></> : <> · <Link href={`${base}&sinweb=1`}>Mostrar las {sinWeb.length} sin web</Link></>)}
              </p>
            </div>
            <div className="acciones-lista">
              <a className="boton" href={`/api/exportar/busqueda?sector=${sector}&zona=${zona}`} download>⬇ Exportar a Excel (CSV)</a>
              {nuevas.length > 0 && (
                <form action={vigilarVarias}>
                  <input type="hidden" name="sector" value={sector} />
                  {nuevas.map((e) => <span key={e.origen.id}><input type="hidden" name="web" value={e.web!} /><input type="hidden" name="nombre" value={e.nombre} /></span>)}
                  <button className="primario">Vigilar las {nuevas.length} nuevas</button>
                </form>
              )}
            </div>
          </div>

          <div className="tabla-scroll">
            <table>
              <thead><tr><th>Empresa</th><th>Teléfono</th><th>Web</th><th>Redes (OSM)</th><th></th></tr></thead>
              <tbody>
                {lista.map((e) => {
                  const ya = e.web ? vigiladas.get(claveWeb(e.web)) : undefined;
                  return (
                    <tr key={e.origen.id}>
                      <td><div className="empresa"><span className="avatar">{e.nombre.charAt(0).toUpperCase()}</span><div><b>{e.nombre}</b><small>{e.direccion ?? ""}</small></div></div></td>
                      <td style={{ whiteSpace: "nowrap" }}>{e.telefono ? telefono(e.telefono.replace(/[^\d+]/g, "")) : <span className="tenue">—</span>}</td>
                      <td>{e.web ? <a href={e.web} target="_blank" rel="noopener noreferrer">{claveWeb(e.web)}</a> : <span className="tenue">Sin web</span>}</td>
                      <td>{Object.keys(e.redes).length ? Object.keys(e.redes).map((r) => <span key={r} className="chip">{r}</span>) : <span className="tenue">—</span>}</td>
                      <td style={{ textAlign: "right" }}>
                        {ya ? <Link href={`/dashboard/${ya}`} className="ver">Ya la vigilas →</Link> : e.web && !e.soloRedes ? (
                          <form action={anadirCompetidor}><input type="hidden" name="web" value={e.web} /><input type="hidden" name="nombre" value={e.nombre} /><input type="hidden" name="sector" value={sector} /><button className="primario">Vigilar</button></form>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="tenue pequeno">Datos © colaboradores de OpenStreetMap (licencia ODbL). La lista se guarda una hora para no saturar su servicio gratuito.</p>
        </>
      )}

      {clave && (
        <details className="tarjeta" open={!!q}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>Búsqueda libre en Google Maps (con estrellas y reseñas)</summary>
          <form className="fila-form" action="/dashboard/buscar">
            <input name="q" defaultValue={q} className="ancho" placeholder="cafeterías en Malasaña" aria-label="Qué buscas y dónde" required maxLength={200} />
            <button className="primario">Buscar en Google</button>
          </form>
          {error && <p className="error-msg">{error}</p>}
          {q && !error && negocios.length === 0 && <p className="tenue">No encontramos negocios para «{q}».</p>}
          {negocios.length > 0 && (
            <div className="tabla-scroll" style={{ boxShadow: "none" }}>
              <table>
                <thead><tr><th>Negocio</th><th>Estrellas</th><th>Reseñas</th><th>Teléfono</th><th>Web</th><th></th></tr></thead>
                <tbody>
                  {negocios.map((n) => {
                    const ya = n.web ? vigiladas.get(claveWeb(n.web)) : undefined;
                    return (
                      <tr key={n.id}>
                        <td><div className="empresa"><span className="avatar">{n.nombre.charAt(0).toUpperCase()}</span><div><b>{n.nombre}</b><small>{n.direccion}</small></div></div></td>
                        <td className="precio-celda">{n.estrellas != null ? `★ ${n.estrellas.toLocaleString("es-ES")}` : "—"}</td>
                        <td>{n.maps ? <a href={n.maps} target="_blank" rel="noopener noreferrer">{n.resenas != null ? n.resenas.toLocaleString("es-ES") : "Ver"} ↗</a> : "—"}</td>
                        <td>{n.telefono ?? "—"}</td>
                        <td>{n.web ? <a href={n.web} target="_blank" rel="noopener noreferrer">{claveWeb(n.web)}</a> : <span className="tenue">{n.soloRedes ? "Solo tiene redes" : "No tiene"}</span>}</td>
                        <td>
                          {ya ? <Link href={`/dashboard/${ya}`}>Ya la vigilas</Link> : n.web ? (
                            <form action={anadirCompetidor}><input type="hidden" name="web" value={n.web} /><input type="hidden" name="nombre" value={n.nombre} /><button className="primario">Vigilar</button></form>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </details>
      )}
    </>
  );
}
