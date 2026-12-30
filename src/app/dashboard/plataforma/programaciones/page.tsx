import Link from "next/link";
import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../../worker/actors";
import { FRECUENCIAS, listarProgramaciones } from "@/lib/plataforma";
import { Cabecera } from "../Cabecera";
import { cambiarProgramacion } from "../acciones";

export const dynamic = "force-dynamic";
const cuando = (d: Date) => d.toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

export default async function Programaciones() {
  const org = await orgActual();
  if (!org) redirect("/login");
  const lista = await listarProgramaciones(org);
  return (
    <>
      <Cabecera migas={[{ texto: "Programaciones" }]} />
      <section className="hero compacto"><h1>Programaciones</h1><p>Ejecuta un Actor cada cierto tiempo, sin acordarte. Combínalas con webhooks para recibir el aviso cuando terminen.</p></section>
      <section className="tarjeta">
        <h2>Nueva programación</h2>
        <p className="tenue">Elige el Actor:</p>
        <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {Object.values(ACTORS).map((a) => <Link key={a.slug} className="boton" href={`/dashboard/plataforma/programaciones/nueva?actor=${a.slug}`}>{a.nombre}</Link>)}
        </p>
      </section>
      <section className="tarjeta" style={{ marginTop: 16 }}>
        <h2>Tus programaciones</h2>
        {lista.length === 0 ? <p className="tenue" style={{ margin: 0 }}>Aún no tienes ninguna.</p> : (
          <div className="tabla-scroll">
            <table>
              <thead><tr><th>Nombre</th><th>Actor</th><th>Frecuencia</th><th>Próxima</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {lista.map((p) => (
                  <tr key={p.id}>
                    <td>{p.nombre ?? <span className="tenue">sin nombre</span>}</td>
                    <td>{ACTORS[p.actor]?.nombre ?? p.actor}</td>
                    <td>{FRECUENCIAS.find((f) => f.minutos === p.cada_minutos)?.etiqueta ?? `Cada ${p.cada_minutos} min`}</td>
                    <td>{p.activa ? cuando(p.siguiente) : "—"}</td>
                    <td><span className={`estado ${p.activa ? "ok" : "robots"}`}>{p.activa ? "Activa" : "En pausa"}</span></td>
                    <td>
                      <form action={cambiarProgramacion} style={{ display: "flex", gap: 6 }}>
                        <input type="hidden" name="id" value={p.id} />
                        <button className="boton" name="accion" value={p.activa ? "pausar" : "reanudar"}>{p.activa ? "Pausar" : "Reanudar"}</button>
                        <button className="boton" name="accion" value="borrar">Borrar</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
