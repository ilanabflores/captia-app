"use client";
import { useActionState } from "react";
import { aCsv } from "@/lib/csv";
import { ATRIBUCION_GOOGLE, filasResenas, type LugarConResenas } from "@/lib/resenas-tipos";
import { buscarResenas } from "../acciones";

const estrellas = (n: number | null) => (n == null ? "—" : "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n)));

/** El CSV se construye aquí, en el navegador, con lo que ya está en pantalla: así no hay que volver a pedirlo a Google (ni pagarlo) ni guardarlo en el servidor. */
function descargar(lugares: LugarConResenas[], consulta: string) {
  const url = URL.createObjectURL(new Blob([aCsv(filasResenas(lugares))], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `resenas-google-${consulta.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "busqueda"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function FormResenas() {
  const [estado, accion, pendiente] = useActionState(buscarResenas, {} as Awaited<ReturnType<typeof buscarResenas>>);
  return (
    <>
      <form action={accion} style={{ display: "grid", gap: 12, maxWidth: 560 }}>
        <input name="consulta" required minLength={2} maxLength={200} placeholder="Hola Coffee Madrid" defaultValue={estado.consulta} autoComplete="off" />
        <select name="max" defaultValue="5" aria-label="Número de negocios">
          {[1, 3, 5, 10, 20].map((n) => <option key={n} value={n}>{n === 1 ? "El primer resultado" : `Hasta ${n} negocios`}</option>)}
        </select>
        <div><button className="boton primario" disabled={pendiente}>{pendiente ? "Consultando Google…" : "Ver reseñas"}</button></div>
      </form>
      {estado.error && <p className="error-msg">{estado.error}</p>}
      {estado.lugares && (
        <>
          <p className="tenue pequeno" style={{ marginTop: 16 }}>{ATRIBUCION_GOOGLE}</p>
          {estado.lugares.length === 0 && <p className="tenue">Google no encontró nada con ese texto.</p>}
          {estado.lugares.length > 0 && <p><button type="button" className="boton" onClick={() => descargar(estado.lugares!, estado.consulta ?? "")}>⬇ CSV (Excel)</button></p>}
          {estado.lugares.map((l) => (
            <section className="tarjeta" key={l.id} style={{ marginTop: 12 }}>
              <h2>{l.maps ? <a href={l.maps} target="_blank" rel="noopener noreferrer">{l.nombre}</a> : l.nombre}</h2>
              <p className="tenue pequeno" style={{ margin: "0 0 8px" }}>{l.direccion ?? "Sin dirección"} · <b>{l.estrellas ?? "—"}</b> {estrellas(l.estrellas)} · {l.total?.toLocaleString("es-ES") ?? "—"} reseñas en Google</p>
              {l.resenas.length === 0 ? <p className="tenue" style={{ margin: 0 }}>Google no muestra reseñas de este lugar.</p> : (
                <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 10 }}>
                  {l.resenas.map((r, i) => (
                    <li key={i} style={{ borderTop: "1px solid #eee", paddingTop: 8 }}>
                      <div><span aria-label={`${r.estrellas ?? "?"} de 5`}>{estrellas(r.estrellas)}</span> · {r.autorUrl ? <a href={r.autorUrl} target="_blank" rel="noopener noreferrer">{r.autor}</a> : r.autor} <span className="tenue pequeno">· {r.hace ?? r.fecha?.slice(0, 10) ?? ""}</span></div>
                      <p style={{ margin: "4px 0 0" }}>{r.texto || <span className="tenue">(sin texto)</span>}</p>
                      {r.textoOriginal && <p className="tenue pequeno" style={{ margin: "4px 0 0" }}>Original{r.idiomaOriginal ? ` (${r.idiomaOriginal})` : ""}: {r.textoOriginal}</p>}
                      {r.url && <a className="pequeno" href={r.url} target="_blank" rel="noopener noreferrer">Ver en Google Maps ↗</a>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </>
      )}
    </>
  );
}
