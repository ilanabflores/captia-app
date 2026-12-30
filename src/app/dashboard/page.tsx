import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, orgActual } from "@/auth";
import { withOrg } from "@/lib/db";
import { leerEmpresas } from "@/lib/datos";
import { Refrescar } from "@/components/Refrescar";
import { Estado, Redes, Variacion, fecha, precio, telefono } from "@/components/ui";
import { anadirCompetidor, salir } from "./acciones";

type Params = { error?: string; q?: string; estado?: string; contacto?: string; redes?: string; sector?: string };

export default async function Dashboard({ searchParams }: { searchParams: Promise<Params> }) {
  const orgId = await orgActual();
  if (!orgId) redirect("/login");
  const sp = await searchParams;
  const session = await auth();
  const empresas = await withOrg(orgId, (c) => leerEmpresas(c));
  const hace7dias = Date.now() - 7 * 86400_000;
  type E = (typeof empresas)[number];

  const tieneContacto = (e: E) => !!(e.ficha && (e.ficha.telefonos.length || e.ficha.emails.length));
  const estadoDe = (e: E) => {
    const w = e.fuentes.find((f) => f.tipo === "web");
    if (!w || !w.ultimo_estado) return "pendiente";
    return w.ultimo_estado === "ok" ? "ok" : "problema";
  };

  // Filtros de la lista (los indicadores y paneles de arriba cuentan siempre todas las empresas)
  const q = String(sp.q ?? "").trim().toLowerCase().slice(0, 100);
  const estado = ["ok", "problema", "pendiente"].includes(sp.estado ?? "") ? sp.estado! : "";
  const sectores = [...new Set(empresas.map((e) => e.sector).filter((s): s is string => !!s))].sort((a, b) => a.localeCompare(b, "es"));
  const haySinSector = empresas.some((e) => !e.sector);
  const sector = sp.sector === "-" ? "-" : sectores.includes(sp.sector ?? "") ? sp.sector! : "";
  const soloContacto = sp.contacto === "1";
  const soloRedes = sp.redes === "1";
  const visibles = empresas.filter(
    (e) =>
      (!q || e.nombre.toLowerCase().includes(q) || (e.web ?? "").toLowerCase().includes(q)) &&
      (!estado || estadoDe(e) === estado) &&
      (!sector || (sector === "-" ? !e.sector : e.sector === sector)) &&
      (!soloContacto || tieneContacto(e)) &&
      (!soloRedes || Object.keys(e.redes).length > 0)
  );
  const filtrando = !!(q || estado || sector || soloContacto || soloRedes);

  const fuentes = empresas.flatMap((e) => e.fuentes);
  const leyendo = fuentes.some((f) => f.activa && !f.ultimo_estado);
  const hayPrecios = empresas.some((e) => e.series.length > 0);
  const hayValoraciones = empresas.some((e) => e.valoracion != null);

  const total = empresas.length;
  const conContacto = empresas.filter(tieneContacto).length;
  const conRedes = empresas.filter((e) => Object.keys(e.redes).length > 0).length;
  const leidas = empresas.filter((e) => estadoDe(e) === "ok").length;
  const conProblema = empresas.filter((e) => estadoDe(e) === "problema").length;
  const pendientes = empresas.filter((e) => estadoDe(e) === "pendiente").length;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);

  const porSector = [...sectores.map((s) => [s, empresas.filter((e) => e.sector === s).length] as const), ...(haySinSector ? ([["Sin sector", empresas.filter((e) => !e.sector).length]] as const) : [])];
  const maxSector = Math.max(1, ...porSector.map(([, n]) => n));
  const actividad = empresas
    .flatMap((e) => e.alertas.map((a) => ({ ...a, empresa: e.nombre, id_empresa: e.id })))
    .sort((a, b) => b.creada_en.getTime() - a.creada_en.getTime())
    .slice(0, 6);
  const cambiosSemana = empresas.reduce((n, e) => n + e.alertas.filter((a) => a.creada_en.getTime() >= hace7dias).length, 0);

  return (
    <>
      <Refrescar activo={leyendo} />
      <section className="hero">
        <h1>Busca cualquier empresa</h1>
        <p>Escribe su nombre o su web y Captia te muestra su información: web, teléfono, redes y más.</p>
        <form action={anadirCompetidor} className="buscador">
          <input name="web" placeholder="Nombre o web: zara, hola.coffee…" aria-label="Nombre o web de la empresa" required autoComplete="off" />
          <button className="primario">Buscar</button>
        </form>
        <ol className="pasos">
          <li><b>1</b> Busca por nombre y elige la empresa</li>
          <li><b>2</b> Mira su ficha: qué hace, cómo contactarla, sus redes</li>
          <li><b>3</b> Pulsa «Seguir» y Captia vuelve a leerla cada semana y te avisa si cambian precios o contenido</li>
        </ol>
        <p className="o">Si escribes una web, la añadimos directamente a tus empresas seguidas · <Link href="/dashboard/buscar">¿Prefieres explorar por tipo de negocio y barrio? →</Link></p>
      </section>
      {sp.error && <p className="error-msg">{sp.error}</p>}

      {total === 0 ? (
        <div className="tarjeta vacio">
          <h2 style={{ fontSize: 18, margin: "0 0 8px", color: "var(--texto)" }}>Todavía no sigues a ninguna empresa</h2>
          <p style={{ margin: "0 0 16px" }}>Busca una empresa arriba, mira su ficha y pulsa «Seguir» para tenerla aquí con sus cambios y novedades.</p>
          <Link href="/dashboard/plataforma/buscar" className="boton primario">Buscar una empresa →</Link>
        </div>
      ) : (
        <>
          <div className="kpis" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
            <div className="kpi"><small>Empresas que sigues</small><b>{total}</b><span>{leidas} con la web leída</span></div>
            <div className="kpi"><small>Cambios esta semana</small><b>{cambiosSemana}</b><span>{cambiosSemana ? "mira la actividad" : "sin novedades"}</span></div>
            <div className="kpi"><small>Necesitan atención</small><b>{conProblema + pendientes}</b><span>{conProblema ? `${conProblema} con problema` : "ninguna con problema"}{pendientes ? ` · ${pendientes} pendientes de leer` : ""}</span></div>
          </div>

          {actividad.length > 0 && (
            <section className="tarjeta">
              <h2>Últimos cambios</h2>
              <ul className="actividad">
                {actividad.map((a) => (
                  <li key={a.id}>
                    <Link href={`/dashboard/${a.id_empresa}`}><b>{a.empresa}</b></Link>
                    <span>{a.descripcion}</span>
                    <small className="tenue">{fecha(a.creada_en)}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="cabecera-lista">
            <h2 className="titulo-seccion" style={{ margin: 0 }}>Empresas que sigues <span className="tenue pequeno">· {filtrando ? `${visibles.length} de ${total}` : total}</span></h2>
            <div className="acciones-lista">
              <a className="boton" href="/api/exportar/competidores" download>⬇ Excel (CSV)</a>
              <Link className="boton primario" href="/dashboard/plataforma/buscar">+ Buscar otra empresa</Link>
            </div>
          </div>

          {total > 4 && (
            <form action="/dashboard" className="filtros-lista">
              <input name="q" defaultValue={q} placeholder="Buscar entre tus empresas" aria-label="Buscar entre tus empresas" maxLength={100} />
              {sectores.length > 0 && (
                <select name="sector" defaultValue={sector} aria-label="Sector">
                  <option value="">Todos los sectores</option>
                  {sectores.map((s) => <option key={s} value={s}>{s}</option>)}
                  {haySinSector && <option value="-">Sin sector</option>}
                </select>
              )}
              <select name="estado" defaultValue={estado} aria-label="Estado de la web">
                <option value="">Cualquier estado</option>
                <option value="ok">Leída bien</option>
                <option value="problema">Con problema</option>
                <option value="pendiente">Pendiente</option>
              </select>
              <button className="primario">Filtrar</button>
              {filtrando && <Link href="/dashboard" className="limpiar">Quitar filtros</Link>}
            </form>
          )}

          {visibles.length === 0 ? (
            <div className="tarjeta vacio">Ninguna empresa cumple esos filtros. <Link href="/dashboard">Quitar filtros</Link></div>
          ) : (
            <div className="tabla-scroll">
              <table>
                <thead><tr><th>Empresa</th><th>Lo que sabemos</th><th>Estado de su web</th><th></th></tr></thead>
                <tbody>
                  {visibles.map((e) => {
                    const serie = e.series[0];
                    const recientes = e.alertas.filter((a) => a.creada_en.getTime() >= hace7dias);
                    const web = e.fuentes.find((f) => f.tipo === "web");
                    const tel = e.ficha?.telefonos[0];
                    const hayRedes = Object.keys(e.redes).length > 0;
                    const hayDatos = !!(tel || hayRedes || serie || e.valoracion != null);
                    return (
                      <tr key={e.id}>
                        <td>
                          <div className="empresa">
                            <span className="avatar">{e.nombre.charAt(0).toUpperCase()}</span>
                            <div>
                              <Link href={`/dashboard/${e.id}`}>{e.nombre}</Link>
                              <small>{e.web ? new URL(e.web).hostname.replace(/^www\./, "") : "—"}</small>
                              {e.sector && <span className="chip sector">{e.sector.length > 34 ? e.sector.slice(0, 32).toLowerCase() + "…" : e.sector}</span>}
                            </div>
                          </div>
                        </td>
                        <td>
                          {hayDatos ? (
                            <div style={{ display: "grid", gap: 4 }}>
                              {tel && <span>{telefono(tel)}</span>}
                              {hayRedes && <Redes redes={e.redes} enlaces={false} />}
                              {serie && <span>{precio(serie.puntos.at(-1)!.valor, serie.puntos.at(-1)!.moneda)}<Variacion puntos={serie.puntos} /> <small className="tenue">{serie.producto}</small></span>}
                              {e.valoracion != null && <span>★ {e.valoracion.toLocaleString("es-ES")}</span>}
                            </div>
                          ) : <span className="tenue">Aún sin datos</span>}
                        </td>
                        <td>
                          {web ? (
                            <div title={web.ultimo_error ?? undefined}>
                              <Estado fuente={web} />
                              {web.ultima_ejecucion && <div className="tenue pequeno" style={{ marginTop: 4 }}>Leída el {fecha(web.ultima_ejecucion)}</div>}
                            </div>
                          ) : <span className="tenue">Sin web</span>}
                          {recientes.length > 0 && <span className="chip cambio">● {recientes.length} {recientes.length === 1 ? "cambio" : "cambios"}</span>}
                        </td>
                        <td><Link href={`/dashboard/${e.id}`} className="ver">Ver ficha →</Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
