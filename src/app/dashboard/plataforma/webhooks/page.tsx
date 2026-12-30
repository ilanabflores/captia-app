import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../../worker/actors";
import { enviosDe, listarWebhooks } from "@/lib/webhooks";
import { Refrescar } from "@/components/Refrescar";
import { Cabecera } from "../Cabecera";
import { accionWebhook } from "../acciones";
import { FormWebhook } from "./FormWebhook";

export const dynamic = "force-dynamic";
const ESTADO: Record<string, string> = { entregado: "ok", pendiente: "aviso", fallido: "error" };

export default async function Webhooks() {
  const org = await orgActual();
  if (!org) redirect("/login");
  const hooks = await listarWebhooks(org);
  const envios = await Promise.all(hooks.map((h) => enviosDe(org, h.id)));
  return (
    <>
      <Refrescar activo={envios.some((l) => l.some((e) => e.estado === "pendiente"))} />
      <Cabecera migas={[{ texto: "Webhooks" }]} />
      <section className="hero compacto"><h1>Webhooks</h1><p>Te avisamos con un POST a tu URL cuando un run termina. Cada envío va firmado y se reintenta si tu servidor falla.</p></section>
      <section className="tarjeta"><h2>Nuevo webhook</h2><FormWebhook actors={Object.values(ACTORS).map((a) => ({ slug: a.slug, nombre: a.nombre }))} /></section>
      {hooks.map((h, i) => (
        <section className="tarjeta" key={h.id} style={{ marginTop: 16 }}>
          <h2 style={{ wordBreak: "break-all" }}>{h.url}</h2>
          <p className="tenue pequeno">{h.eventos.join(" · ")} · {h.actor ? ACTORS[h.actor]?.nombre ?? h.actor : "todos los Actors"}</p>
          <form action={accionWebhook} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input type="hidden" name="id" value={h.id} />
            <button className="boton" name="accion" value="probar">Enviar prueba</button>
            <button className="boton" name="accion" value="borrar">Borrar</button>
          </form>
          {envios[i].length === 0 ? <p className="tenue" style={{ margin: 0 }}>Todavía no se ha enviado nada.</p> : (
            <table>
              <thead><tr><th>Evento</th><th>Estado</th><th>Intentos</th><th>Detalle</th></tr></thead>
              <tbody>{envios[i].map((e) => (
                <tr key={e.id}><td>{e.evento}</td><td><span className={`estado ${ESTADO[e.estado]}`}>{e.estado}</span></td><td>{e.intentos}</td><td className="tenue">{e.error ?? (e.codigo ? `HTTP ${e.codigo}` : "en cola")}</td></tr>
              ))}</tbody>
            </table>
          )}
        </section>
      ))}
      <section className="tarjeta" style={{ marginTop: 16 }}>
        <h2>Verificar la firma</h2>
        <p className="tenue pequeno">Cada envío trae <code>X-Captia-Signature: t=&lt;segundos&gt;,v1=&lt;hex&gt;</code>. Calcula <code>HMAC_SHA256(secreto, t + &quot;.&quot; + cuerpo)</code>, compara con <code>v1</code> y rechaza si <code>t</code> tiene más de 5 minutos.</p>
      </section>
    </>
  );
}
