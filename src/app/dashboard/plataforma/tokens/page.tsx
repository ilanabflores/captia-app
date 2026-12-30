import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { fecha } from "@/components/ui";
import { listarTokens } from "@/lib/plataforma";
import { Cabecera } from "../Cabecera";
import { quitarToken } from "../acciones";
import { FormToken } from "./FormToken";

export const dynamic = "force-dynamic";

export default async function Tokens() {
  const org = await orgActual();
  if (!org) redirect("/login");
  const tokens = await listarTokens(org);
  return (
    <>
      <Cabecera migas={[{ texto: "Claves de API" }]} />
      <section className="hero compacto"><h1>Claves de API</h1><p>Úsalas en la cabecera <code>Authorization: Bearer cap_…</code> desde n8n, scripts o tu propia app.</p></section>
      <section className="tarjeta"><h2>Nueva clave</h2><FormToken /></section>
      <section className="tarjeta" style={{ marginTop: 16 }}>
        <h2>Tus claves</h2>
        {tokens.length === 0 ? <p className="tenue" style={{ margin: 0 }}>Aún no tienes ninguna.</p> : (
          <table>
            <thead><tr><th>Nombre</th><th>Empieza por</th><th>Creada</th><th>Último uso</th><th /></tr></thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id}>
                  <td>{t.nombre}</td><td><code>{t.prefijo}…</code></td><td>{fecha(t.creado_en)}</td><td>{t.ultimo_uso ? fecha(t.ultimo_uso) : "nunca"}</td>
                  <td><form action={quitarToken}><input type="hidden" name="id" value={t.id} /><button className="boton">Borrar</button></form></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
