// Pruebas del servidor MCP propio (manejarMensaje) y de la especificación OpenAPI. Necesita DATABASE_URL de pruebas y PERMITIR_HOSTS_PRIVADOS=1:
// npx tsx worker/test-mcp.ts
import assert from "node:assert/strict";
import http from "node:http";
import { pool, withOrg } from "../src/lib/db";
import { HERRAMIENTAS, manejarMensaje } from "../src/lib/mcp";
import { especificacion } from "../src/lib/openapi";

let fallos = 0;
const prueba = async (n: string, f: () => Promise<void> | void) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };
let seq = 0;
const rpc = async (org: string, method: string, params?: Record<string, unknown>) => (await manejarMensaje(org, { jsonrpc: "2.0", id: ++seq, method, params })) as any;
const llamar = async (org: string, name: string, args: Record<string, unknown> = {}) => rpc(org, "tools/call", { name, arguments: args });

async function main() {
  const web = http.createServer((_rq, rs) => rs.writeHead(200, { "content-type": "text/html" }).end("<html><head><title>Café Prueba</title></head><body><main><h1>Hola</h1><p>Texto de prueba</p></main></body></html>"));
  await new Promise<void>((ok) => web.listen(0, "127.0.0.1", ok));
  const puerto = (web.address() as { port: number }).port;
  const org = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('test-mcp') RETURNING id")).rows[0].id as string;
  const otra = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('test-mcp-otra') RETURNING id")).rows[0].id as string;

  await prueba("initialize: versión de protocolo, capacidad de herramientas y nombre del servidor", async () => {
    const r = await rpc(org, "initialize", { protocolVersion: "2025-03-26" });
    assert.equal(r.result.serverInfo.name, "captia");
    assert.ok(r.result.capabilities.tools);
    assert.equal(r.id, seq);
  });
  await prueba("notificaciones no tienen respuesta; ping responde vacío", async () => {
    assert.equal(await manejarMensaje(org, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
    assert.deepEqual((await rpc(org, "ping")).result, {});
  });
  await prueba("tools/list: todas las herramientas con nombre, descripción y esquema de objeto", async () => {
    const t = (await rpc(org, "tools/list")).result.tools as { name: string; inputSchema: { type: string } }[];
    assert.equal(t.length, HERRAMIENTAS.length);
    assert.ok(t.every((x) => x.inputSchema.type === "object"));
    for (const n of ["buscar_empresas", "leer_web", "lanzar_actor", "resultados_run"]) assert.ok(t.some((x) => x.name === n), n);
  });
  await prueba("mensaje inválido y método desconocido → error JSON-RPC", async () => {
    assert.equal(((await manejarMensaje(org, { foo: 1 } as never)) as any).error.code, -32600);
    assert.equal((await rpc(org, "no/existe")).error.code, -32601);
    assert.equal((await llamar(org, "borrar_todo")).error.code, -32602);
  });
  await prueba("leer_web: lee una página local y devuelve su contenido", async () => {
    const r = await llamar(org, "leer_web", { url: `http://127.0.0.1:${puerto}/`, formatos: ["markdown"] });
    assert.ok(!r.result.isError, r.result.content?.[0]?.text);
    assert.match(r.result.content[0].text, /Texto de prueba/);
  });
  await prueba("leer_web: URL no válida → isError con mensaje, no excepción", async () => {
    const r = await llamar(org, "leer_web", { url: "no es una url" });
    assert.equal(r.result.isError, true);
  });
  await prueba("lanzar_actor → estado_run → resultados_run, con aislamiento entre organizaciones", async () => {
    const l = JSON.parse((await llamar(org, "lanzar_actor", { actor: "web-map", entrada: { url: `http://127.0.0.1:${puerto}/`, limite: 5 } })).result.content[0].text);
    assert.equal(l.estado, "QUEUED");
    const e = JSON.parse((await llamar(org, "estado_run", { id: l.id })).result.content[0].text);
    assert.equal(e.actor, "web-map");
    assert.equal((await llamar(otra, "estado_run", { id: l.id })).result.isError, true, "otra organización no ve el run");
    assert.equal((await llamar(org, "estado_run", { id: "../etc/passwd" })).result.isError, true);
    const res = JSON.parse((await llamar(org, "resultados_run", { id: l.id })).result.content[0].text);
    assert.equal(res.total, 0);
  });
  await prueba("lanzar_actor: actor inexistente y entrada inválida → isError", async () => {
    assert.equal((await llamar(org, "lanzar_actor", { actor: "nada" })).result.isError, true);
    assert.equal((await llamar(org, "lanzar_actor", { actor: "web-map", entrada: {} })).result.isError, true);
  });
  await prueba("listar_competidores respeta RLS (solo los de la organización)", async () => {
    await withOrg(org, (c) => c.query("INSERT INTO saas_competidores (organizacion_id, nombre, web) VALUES ($1,'Mío','https://mio.test')", [org]));
    await withOrg(otra, (c) => c.query("INSERT INTO saas_competidores (organizacion_id, nombre, web) VALUES ($1,'Ajeno','https://ajeno.test')", [otra]));
    const l = JSON.parse((await llamar(org, "listar_competidores")).result.content[0].text) as { nombre: string }[];
    assert.deepEqual(l.map((x) => x.nombre), ["Mío"]);
  });
  await prueba("buscar_empresas: valida longitud y recorta la salida", async () => {
    assert.equal((await llamar(org, "buscar_empresas", { q: "a" })).result.isError, true);
    const r = await llamar(org, "buscar_empresas", { q: "zara'; DROP TABLE saas_censo_locales;--" });
    assert.ok(!r.result.isError);
    assert.ok((await pool.query("SELECT count(*)::int n FROM saas_censo_locales")).rows[0].n >= 0);
  });
  await prueba("consultar_resenas sin clave → isError claro", async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    const r = await llamar(org, "consultar_resenas", { consulta: "Hola Coffee" });
    assert.match(r.result.content[0].text, /GOOGLE_PLACES_API_KEY/);
  });
  await prueba("OpenAPI: versión 3.1, servidor, esquema Bearer y rutas con parámetros de ruta", () => {
    const e = especificacion("https://captia.test") as any;
    assert.equal(e.openapi, "3.1.0");
    assert.equal(e.servers[0].url, "https://captia.test/api/v1");
    assert.equal(e.components.securitySchemes.bearer.scheme, "bearer");
    assert.ok(e.paths["/runs/{id}"].get.parameters[0].required);
    assert.ok(e.paths["/empresas"].get);
  });

  await pool.query("DELETE FROM saas_organizaciones WHERE id = ANY($1)", [[org, otra]]);
  web.close();
  await pool.end();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
  process.exit(fallos ? 1 : 0);
}
main();
