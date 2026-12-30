import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { orgActual } from "@/auth";
import { withOrg, pool } from "@/lib/db";
import { leerEmpresas } from "@/lib/datos";
import { Refrescar } from "@/components/Refrescar";
import { Estado, Grafico, Redes, Variacion, fecha, precio, telefono } from "@/components/ui";
import { anadirFuente, borrarCompetidor } from "../acciones";
import { actualizarRedes } from "../empresas/acciones";
import { calcularInsights } from "@/lib/insights";
import { hayClaves, leerSeguimiento } from "@/lib/seguimiento";
import { analizarPerfil } from "@/lib/redes";
import { NOMBRES_REDES } from "@/components/ui";

export default async function Ficha({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const orgId = await orgActual();
  if (!orgId) redirect("/login");
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const sp = await searchParams;
  // RLS: si la empresa es de otra organización, no aparece y se responde 404
  const [e] = await withOrg(orgId, (c) => leerEmpresas(c, id));
  if (!e) notFound();
  const seg = await withOrg(orgId, (c) => leerSeguimiento(c, id));
  const ia = (await withOrg(orgId, (c) =>
    c.query(
      "SELECT resumen, propuesta_valor, servicios, tecnologias, origen, creado_en FROM saas_analisis WHERE competidor_id=$1 AND resumen IS NOT NULL ORDER BY creado_en DESC LIMIT 1",
      [id]
    )
  )).rows[0] as { resumen: string | null; propuesta_valor: string | null; servicios: string | null; tecnologias: string | null; origen: string | null; creado_en: Date } | undefined;
  // "a, b (c, d), e" → ["a", "b (c, d)", "e"]: no se parte por las comas que van entre paréntesis
  const lista = (t: string | null) => (t ?? "").split(/,\s*(?![^()]*\))/).map((x) => x.trim()).filter(Boolean);
  const hayIA = !!ia && !!(ia.resumen || ia.propuesta_valor || ia.servicios || ia.tecnologias);
  const insights = calcularInsights({
    precios: e.series.map((s) => ({ producto: s.producto, moneda: s.puntos.at(-1)?.moneda ?? null, puntos: s.puntos.map((p) => ({ valor: p.valor, fecha: p.fecha })) })),
    ...seg,
  });
  const conClaves = hayClaves();
  const plan = await pool.query(
    "SELECT p.frecuencia_minima FROM saas_organizaciones o JOIN saas_planes p ON p.nombre=o.plan WHERE o.id=$1",
    [orgId]
  );
  const permiteDiaria = plan.rows[0]?.frecuencia_minima === "diaria";
  const fuenteWeb = e.fuentes.find((x) => x.tipo === "web" && x.url === e.web) ?? e.fuentes.find((x) => x.tipo === "web");
  const noLeida = !!fuenteWeb && ["bloqueado", "robots", "error"].includes(fuenteWeb.ultimo_estado ?? "");
  const motivoNoLeida = fuenteWeb?.ultimo_estado === "robots"
    ? "su web pide que no la lean programas automáticos (robots.txt)"
    : fuenteWeb?.ultimo_estado === "bloqueado"
      ? "su web bloquea a los programas automáticos (verificación anti-bots)"
      : "hubo un error al abrirla";
  const avisoNoLeida = (
    <p className="tenue" style={{ margin: 0 }}>
      No pudimos leer esta web: {motivoNoLeida}. Captia respeta ese bloqueo y no intenta saltárselo, así que no hay datos de esta empresa.
    </p>
  );
  const ultimaLectura = e.fuentes.map((f) => f.ultima_ejecucion).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

  return (
    <>
      <Refrescar activo={e.fuentes.some((x) => x.activa && !x.ultimo_estado)} />
      <nav className="migas"><Link href="/dashboard">Empresas que sigues</Link><span>/</span><b>{e.nombre}</b></nav>
      <div className="ficha-cabecera">
        <span className="avatar grande">{e.nombre.charAt(0).toUpperCase()}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{e.nombre}</h1>
          <div className="sub-ficha">
            {e.sector && <span className="chip sector">{e.sector}</span>}
            {e.web && <a href={e.web} target="_blank" rel="noopener noreferrer">{e.web}</a>}
            {ultimaLectura && <span className="tenue pequeno">Última lectura: {fecha(ultimaLectura)}</span>}
          </div>
        </div>
        {e.web && <a className="boton" href={e.web} target="_blank" rel="noopener noreferrer">Visitar web ↗</a>}
      </div>
      {sp.error && <p className="error-msg">{sp.error}</p>}

      <section className="tarjeta">
        <h2>Qué ha cambiado</h2>
        {insights.length === 0 ? (
          <p className="tenue" style={{ margin: 0 }}>Sin cambios por ahora. Captia compara cada lectura con la anterior y aquí te dirá si cambian precios, seguidores, publicaciones o la nota en Google.</p>
        ) : (
          <ul className="lista">
            {insights.map((i, k) => (
              <li key={k}>{i.gravedad === "importante" ? "● " : "○ "}{i.texto}<div className="tenue pequeno">{fecha(i.fecha)}</div></li>
            ))}
          </ul>
        )}
      </section>

      <section className="tarjeta">
        <h2>Resumen de la empresa</h2>
        {(() => {
          const f = e.ficha;
          const hayRedes = Object.keys(e.redes).length > 0;
          const filas = !!(f && (f.descripcion || f.servicios.length || f.telefonos.length || f.emails.length || f.direccion)) || hayRedes || e.valoracion != null;
          if (!filas && noLeida) return avisoNoLeida;
          if (!filas && !ultimaLectura) return <p className="tenue" style={{ margin: 0 }}>Todavía no hemos leído su web. Captia la lee en el siguiente ciclo (si el lector está en marcha, en unos minutos) y aquí aparecerán su descripción, contacto y redes.</p>;
          return (
            <dl className="ficha">
              {f?.descripcion && (<><dt>Qué hace</dt><dd>{f.descripcion}</dd></>)}
              {f && f.servicios.length > 0 && (<><dt>Servicios</dt><dd>{f.servicios.map((x) => <span className="chip" key={x}>{x}</span>)}</dd></>)}
              {f && f.telefonos.length > 0 && (<><dt>Teléfono</dt><dd>{f.telefonos.map((t, k) => <span key={t}>{k > 0 && " · "}<a href={`tel:${t}`}>{telefono(t)}</a></span>)}</dd></>)}
              {f && f.emails.length > 0 && (<><dt>Email</dt><dd>{f.emails.map((m, k) => <span key={m}>{k > 0 && " · "}<a href={`mailto:${m}`}>{m}</a></span>)}</dd></>)}
              {f?.direccion && (<><dt>Dirección</dt><dd>{f.direccion}</dd></>)}
              {hayRedes && (<><dt>Redes</dt><dd><Redes redes={e.redes} enlaces /></dd></>)}
              {e.valoracion != null && (<><dt>Valoración</dt><dd>★ {e.valoracion.toLocaleString("es-ES")}{e.resenas != null && ` · ${e.resenas.toLocaleString("es-ES")} reseñas`}</dd></>)}
              {e.web && (<><dt>Reseñas</dt><dd><a href={e.redes.google ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.nombre)}`} target="_blank" rel="noopener noreferrer">{e.redes.google ? "Abrir su ficha en Google Maps ↗" : "Buscarla en Google Maps ↗"}</a></dd></>)}
              {!filas && !noLeida && !!ultimaLectura && (<><dt>Datos</dt><dd className="tenue">Su web no publica descripción, teléfono ni redes que Captia pueda leer.</dd></>)}
            </dl>
          );
        })()}
      </section>

      {hayIA && ia && (
        <section className="tarjeta">
          <h2>Análisis con IA</h2>
          <dl className="ficha">
            {ia.resumen && (<><dt>Resumen</dt><dd>{ia.resumen}</dd></>)}
            {ia.propuesta_valor && (<><dt>Propuesta de valor</dt><dd>{ia.propuesta_valor}</dd></>)}
            {ia.servicios && (<><dt>Servicios</dt><dd>{lista(ia.servicios).map((x) => <span className="chip" key={x}>{x}</span>)}</dd></>)}
            {ia.tecnologias && (<><dt>Tecnologías</dt><dd>{lista(ia.tecnologias).map((x) => <span className="chip" key={x}>{x}</span>)}</dd></>)}
          </dl>
          <p className="tenue pequeno" style={{ margin: "10px 0 0" }}>
            Análisis generado con IA a partir del texto de su web ({fecha(ia.creado_en)}). Puede contener errores: compruébalo en su web antes de usarlo.
          </p>
        </section>
      )}

      {Object.keys(e.redes).length > 0 && (
      <section className="tarjeta">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Redes sociales</h2>
          {Object.keys(e.redes).length > 0 && conClaves && (
            <form action={actualizarRedes}><input type="hidden" name="competidor" value={e.id} /><button>Actualizar redes ahora</button></form>
          )}
        </div>
        {Object.keys(e.redes).length === 0 ? (
          <p className="tenue">Todavía no hemos encontrado sus redes. Se detectan al leer su web.</p>
        ) : (
          <>
            {!conClaves && <p className="tenue pequeno">Para ver seguidores y publicaciones hay que configurar en el servidor <code>YOUTUBE_API_KEY</code> y/o <code>INSTAGRAM_ACCESS_TOKEN</code> + <code>INSTAGRAM_USER_ID</code>. Captia solo usa APIs oficiales: no raspa redes sociales.</p>}
            {Object.entries(e.redes).map(([red, url]) => {
              const p = analizarPerfil(url);
              const pts = seg.seguidores[red] ?? [];
              const ult = pts.at(-1), pen = pts.at(-2);
              const pubs = seg.publicaciones[red]?.actual ?? [];
              const sinApi = !["youtube", "instagram"].includes(red);
              return (
                <div key={red} style={{ borderTop: "1px solid #eee", paddingTop: 10, marginTop: 10 }}>
                  <b><a href={url} target="_blank" rel="noopener noreferrer">{NOMBRES_REDES[red] ?? red}{p ? ` · ${p.usuario}` : ""} ↗</a></b>
                  {ult ? (
                    <span> · {ult.valor.toLocaleString("es-ES")} seguidores{pen && pen.valor !== ult.valor && <span className="tenue"> ({ult.valor > pen.valor ? "+" : "−"}{Math.abs(ult.valor - pen.valor).toLocaleString("es-ES")} desde el {fecha(pen.fecha)})</span>}</span>
                  ) : sinApi ? <span className="tenue pequeno"> · sin API pública: solo el enlace</span> : conClaves ? <span className="tenue pequeno"> · aún sin lectura (pulsa «Actualizar redes ahora»; Instagram solo funciona con cuentas profesionales)</span> : null}
                  {pubs.length > 0 && (
                    <ul className="lista" style={{ marginTop: 6 }}>
                      {pubs.slice(0, 5).map((x, k) => (
                        <li key={k}>
                          {x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer">{x.texto.slice(0, 140) || "(sin texto)"}</a> : (x.texto.slice(0, 140) || "(sin texto)")}
                          <div className="tenue pequeno">{x.fecha ? fecha(new Date(x.fecha)) : ""}{x.meGusta != null && ` · ${x.meGusta.toLocaleString("es-ES")} me gusta`}{x.comentarios != null && ` · ${x.comentarios.toLocaleString("es-ES")} comentarios`}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </>
        )}
      </section>
      )}

      <section className="tarjeta">
        <h2>Productos y precios</h2>
        {e.series.length === 0 ? (
          <p className="tenue">Todavía no hay precios. Captia busca los productos en la web del competidor; si su web no publica la lista, añade el link de un producto abajo, en Fuentes.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Producto</th><th>Precio actual</th><th>Variación</th><th>Última lectura</th></tr></thead>
              <tbody>
                {e.series.map((s) => {
                  const ultimo = s.puntos.at(-1)!;
                  return (
                    <tr key={s.producto}>
                      <td>{s.producto}</td>
                      <td className="precio-celda">{precio(ultimo.valor, ultimo.moneda)}</td>
                      <td>{s.puntos.length > 1 ? <Variacion puntos={s.puntos} /> : <span className="tenue pequeno">primera lectura</span>}</td>
                      <td className="tenue">{fecha(ultimo.fecha)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {e.series.some((s) => s.puntos.some((p) => p.valor !== s.puntos[0].valor)) && (
        <section className="tarjeta">
          <h2>Historial de precios</h2>
          {e.series.filter((s) => s.puntos.some((p) => p.valor !== s.puntos[0].valor)).map((s) => (
            <div key={s.producto} style={{ marginBottom: 20 }}>
              <b>{s.producto}</b>
              <Grafico puntos={s.puntos} />
            </div>
          ))}
        </section>
      )}

      <section className="tarjeta">
        <h2>Alertas</h2>
        {e.alertas.length === 0 ? <p className="tenue">Sin alertas por ahora.</p> : (
          <ul className="lista">
            {e.alertas.map((a) => (
              <li key={a.id}>
                {a.descripcion}
                <div className="tenue pequeno url">{fecha(a.creada_en)} · {a.url}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="tarjeta">
        <h2>Fuentes</h2>
        {e.fuentes.length === 0 ? <p className="tenue">Esta empresa no tiene fuentes.</p> : (
          <ul className="lista">
            {e.fuentes.map((f) => (
              <li key={f.id}>
                <Estado fuente={f} /> <b>{f.tipo === "producto" ? "Producto" : f.tipo === "web" ? "Web" : f.tipo}</b>
                <span className="tenue"> · {f.frecuencia} · {f.ultima_ejecucion ? `última lectura: ${fecha(f.ultima_ejecucion)}` : "aún sin leer"}</span>
                <div className="pequeno url">{f.url}</div>
                {f.ultimo_error && <div className="detalle-error">{f.ultimo_error}</div>}
              </li>
            ))}
          </ul>
        )}
        {(
          <form action={anadirFuente} className="fila-form" style={{ marginBottom: 0 }}>
            <input type="hidden" name="competidor" value={e.id} />
            <select name="tipo" aria-label="Tipo de fuente" defaultValue="producto">
              <option value="producto">Producto</option>
              <option value="web">Web</option>
            </select>
            <input name="url" className="ancho" placeholder="https://tienda.com/producto" aria-label="URL" required />
            <select name="frecuencia" aria-label="Frecuencia" defaultValue="semanal">
              <option value="semanal">Semanal</option>
              <option value="diaria" disabled={!permiteDiaria}>Diaria{permiteDiaria ? "" : " (planes de pago)"}</option>
            </select>
            <button className="primario">Añadir fuente</button>
          </form>
        )}
      </section>

      <details className="borrar">
        <summary>Borrar este competidor</summary>
        <p>Se borrará <b>{e.nombre}</b> con todos sus precios, historial y alertas. No se puede deshacer.</p>
        <form action={borrarCompetidor}>
          <input type="hidden" name="competidor" value={e.id} />
          <button className="peligro">Sí, borrar {e.nombre}</button>
        </form>
      </details>
    </>
  );
}
