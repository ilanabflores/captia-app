import { notFound, redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../../../worker/actors";
import { FRECUENCIAS } from "@/lib/plataforma";
import { Cabecera } from "../../Cabecera";
import { CamposActor } from "../../CamposActor";
import { programarActor } from "../../acciones";

export default async function NuevaProgramacion({ searchParams }: { searchParams: Promise<{ actor?: string; error?: string }> }) {
  if (!(await orgActual())) redirect("/login");
  const sp = await searchParams;
  const actor = ACTORS[sp.actor ?? ""];
  if (!actor) notFound();
  return (
    <>
      <Cabecera migas={[{ texto: "Programaciones", href: "/dashboard/plataforma/programaciones" }, { texto: `Programar ${actor.nombre}` }]} />
      <section className="hero compacto"><h1>Programar {actor.nombre}</h1><p>Se ejecuta solo con esta entrada. Si la anterior ejecución sigue en marcha, se salta esa vuelta.</p></section>
      {sp.error && <p className="error-msg">{sp.error}</p>}
      <section className="tarjeta">
        <form action={programarActor} style={{ display: "grid", gap: 14, maxWidth: 560 }}>
          <input type="hidden" name="actor" value={actor.slug} />
          <label style={{ display: "grid", gap: 4 }}><b>Nombre (opcional)</b><input name="nombre" maxLength={80} placeholder="p. ej. Cafeterías de Malasaña" /></label>
          <label style={{ display: "grid", gap: 4 }}><b>Frecuencia</b>
            <select name="cada" defaultValue="1440">{FRECUENCIAS.map((f) => <option key={f.minutos} value={f.minutos}>{f.etiqueta}</option>)}</select>
          </label>
          <CamposActor actor={actor} />
          <div><button className="boton primario">Crear programación</button></div>
        </form>
      </section>
    </>
  );
}
