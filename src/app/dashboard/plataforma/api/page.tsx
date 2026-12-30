import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { HERRAMIENTAS } from "@/lib/mcp";
import { Cabecera } from "../Cabecera";

export const dynamic = "force-dynamic";

export default async function PaginaApi() {
  if (!(await orgActual())) redirect("/login");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const base = `${h.get("x-forwarded-proto") ?? "http"}://${host}`;
  const curl = `curl -X POST ${base}/api/v1/scrape \\\n  -H "Authorization: Bearer cap_…" -H "Content-Type: application/json" \\\n  -d '{"url":"https://example.com","formatos":["markdown"]}'`;
  const busqueda = `curl "${base}/api/v1/empresas?q=zara" -H "Authorization: Bearer cap_…"`;
  const claude = `claude mcp add --transport http captia ${base}/api/mcp \\\n  --header "Authorization: Bearer cap_…"`;
  const json = JSON.stringify({ mcpServers: { captia: { type: "http", url: `${base}/api/mcp`, headers: { Authorization: "Bearer cap_…" } } } }, null, 2);
  return (
    <>
      <Cabecera migas={[{ texto: "API y MCP" }]} />
      <div className="pf-titulo"><h1>API y servidor MCP propios</h1><p>Usa Captia desde tu código o desde un asistente de IA con el mismo token.</p></div>
      <div className="pf-panel"><div className="cab"><b>1. Crea una clave</b><Link className="pf-boton pequeno primario" href="/dashboard/plataforma/tokens">Claves de API</Link></div><p className="vacio">Se muestra una sola vez y empieza por <code>cap_</code>. Sirve para la API y para el MCP. Guárdala en tu gestor de secretos, no en el código.</p></div>
      <div className="pf-panel"><div className="cab"><b>2. API REST</b><a className="pf-boton pequeno" href="/api/v1/openapi.json">OpenAPI (JSON)</a></div><pre>{curl}</pre><pre style={{ borderTop: "1px solid #f0eef7" }}>{busqueda}</pre><p className="vacio">Base: <code>{base}/api/v1</code> · 120 peticiones/minuto · importa el OpenAPI en Postman, Insomnia o un generador de clientes.</p></div>
      <div className="pf-panel"><div className="cab"><b>3. Servidor MCP</b><code>{base}/api/mcp</code></div><pre>{claude}</pre><pre style={{ borderTop: "1px solid #f0eef7" }}>{json}</pre><p className="vacio">Transporte HTTP (Streamable HTTP) con autenticación Bearer. Vale para Claude Code, Claude Desktop y cualquier cliente MCP compatible. Si usas un cliente remoto, el servidor debe ser accesible por HTTPS.</p></div>
      <div className="pf-panel"><div className="cab"><b>Herramientas MCP</b><span className="tenue">{HERRAMIENTAS.length}</span></div>
        <table><thead><tr><th>Herramienta</th><th>Qué hace</th></tr></thead><tbody>{HERRAMIENTAS.map((t) => <tr key={t.name}><td><code>{t.name}</code></td><td>{t.description}</td></tr>)}</tbody></table></div>
      <p className="tenue pequeno" style={{ textAlign: "center" }}>Captia respeta robots.txt y no esquiva bloqueos ni CAPTCHAs; redes y reseñas solo por APIs oficiales.</p>
    </>
  );
}
