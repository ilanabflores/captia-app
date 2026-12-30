// Prueba de la plataforma con base de datos real: DATABASE_URL=<base de pruebas> PERMITIR_HOSTS_PRIVADOS=1 SCRAPER_RETARDO_MS=0 npx tsx worker/test-plataforma.ts
import http from "node:http";
import assert from "node:assert/strict";
import { pool, withOrg } from "../src/lib/db";
import { abortarRun, crearProgramacion, crearRun, crearToken, dispararProgramaciones, ejecutarRun, leerItems, leerRun, listarProgramaciones, orgDeToken, filasCsv, type Run } from "../src/lib/plataforma";
import { crearWebhook, encolarPrueba, enviosDe, entregar, firmar, listarWebhooks, reclamarEnvios } from "../src/lib/webhooks";
import { createHmac } from "node:crypto";

const pagina = (t: string, cuerpo: string) => `<!doctype html><html lang="es"><head><title>${t}</title><meta name="description" content="Desc ${t}"></head><body><nav><a href="/">Menú</a></nav><main><h1>${t}</h1><p>${"Contenido de prueba largo. ".repeat(15)}</p>${cuerpo}</main><footer>pie</footer></body></html>`;
const web: Record<string, string> = {
  "/": pagina("Inicio", '<a href="/a">A</a> <a href="/b">B</a> <a href="/f.pdf">pdf</a> <a href="https://otro.example.org/x">fuera</a> <p>Tel 910 123 456 hola@prueba-negocio.es</p>'),
  "/a": pagina("Página A", '<a href="/c">C</a><a href="/">inicio</a>'),
  "/b": pagina("Página B", ""),
  "/c": pagina("Página C", ""),
};
const srv = http.createServer((q, r) => {
  const p = new URL(q.url!, "http://x").pathname;
  if (p === "/robots.txt") { r.writeHead(404).end(); return; }
  if (p === "/sitemap.xml") { r.setHeader("content-type", "application/xml").end(`<urlset><url><loc>http://127.0.0.1:${(srv.address() as any).port}/b</loc></url></urlset>`); return; }
  if (web[p]) { r.setHeader("content-type", "text/html; charset=utf-8").end(web[p]); return; }
  r.writeHead(404).end("no");
});
async function main() {
await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${(srv.address() as any).port}`;

const org = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('test-plataforma') RETURNING id")).rows[0].id as string;
const otra = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('otra') RETURNING id")).rows[0].id as string;
let fallos = 0;
const prueba = async (n: string, f: () => Promise<void>) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };
const lanzar = async (slug: string, input: unknown) => {
  const run = await crearRun(org, slug, input, "api");
  const [tomado] = (await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='RUNNING', inicio=now() WHERE id=$1 RETURNING *", [run.id]))).rows as Run[];
  await ejecutarRun(org, tomado);
  return (await leerRun(org, run.id))!;
};

await prueba("web-scraper: markdown limpio (sin menú ni pie) y metadatos", async () => {
  const r = await lanzar("web-scraper", { url: base + "/", formatos: ["markdown", "links", "contacto"] });
  assert.equal(r.estado, "SUCCEEDED", r.error ?? "");
  const { items } = await leerItems(org, r.dataset_id!);
  const it = items[0] as any;
  assert.match(it.markdown, /^# Inicio/);
  assert.doesNotMatch(it.markdown, /Menú|pie/);
  assert.equal(it.metadata.titulo, "Inicio");
  assert.equal(it.metadata.idioma, "es");
  assert.ok(it.links.includes(base + "/a"));
  assert.ok(it.contacto.emails.includes("hola@prueba-negocio.es"));
});

await prueba("web-crawler: sigue enlaces, ignora pdf y otros dominios, respeta límite y profundidad", async () => {
  const r = await lanzar("web-crawler", { url: base + "/", limite: 10, profundidad: 1 });
  const { items } = await leerItems(org, r.dataset_id!);
  assert.deepEqual(items.map((i: any) => new URL(i.url).pathname).sort(), ["/", "/a", "/b"]); // /c está a profundidad 2
  const r2 = await lanzar("web-crawler", { url: base + "/", limite: 2, profundidad: 3 });
  assert.equal((await leerItems(org, r2.dataset_id!)).total, 2);
  const r3 = await lanzar("web-crawler", { url: base + "/", limite: 10, profundidad: 3, excluir: ["/a"] });
  assert.ok(!(await leerItems(org, r3.dataset_id!)).items.some((i: any) => i.url.endsWith("/a") || i.url.endsWith("/c")));
  assert.equal(r.stats.paginas, 3);
});

await prueba("web-map: sitemap + enlaces de la portada", async () => {
  const r = await lanzar("web-map", { url: base + "/" });
  const urls = (await leerItems(org, r.dataset_id!)).items.map((i: any) => i.url);
  assert.ok(urls.includes(base + "/b") && urls.includes(base + "/a"));
});

await prueba("errores: página inexistente → FAILED con motivo", async () => {
  const r = await lanzar("web-scraper", { url: base + "/no-existe" });
  assert.equal(r.estado, "FAILED");
  assert.match(r.error ?? "", /404/);
});

await prueba("validación: entrada inválida y actor inexistente", async () => {
  await assert.rejects(crearRun(org, "web-crawler", { url: base, limite: 99999 }), /limite/);
  await assert.rejects(crearRun(org, "no-existe", {}), /no existe/);
  await assert.rejects(crearRun(org, "web-scraper", { url: "http://127.0.0.1" , formatos: [] }), /formatos/);
});

await prueba("abortar: un run en cola pasa a ABORTED; uno en marcha a ABORTING", async () => {
  const q = await crearRun(org, "web-scraper", { url: base + "/" });
  assert.equal((await abortarRun(org, q.id))?.estado, "ABORTED");
  const m = await crearRun(org, "web-crawler", { url: base + "/", limite: 50, profundidad: 3 });
  await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='RUNNING' WHERE id=$1", [m.id]));
  assert.equal((await abortarRun(org, m.id))?.estado, "ABORTING");
  await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='RUNNING' WHERE id=$1", [m.id]));
  await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='ABORTING' WHERE id=$1", [m.id]));
  const [tomado] = (await withOrg(org, (c) => c.query("SELECT * FROM saas_runs WHERE id=$1", [m.id]))).rows as Run[];
  await ejecutarRun(org, tomado);
  assert.equal((await leerRun(org, m.id))!.estado, "ABORTED");
});

await prueba("aislamiento: otra organización no ve runs ni datasets", async () => {
  const r = await lanzar("web-scraper", { url: base + "/" });
  assert.equal(await leerRun(otra, r.id), null);
  assert.equal((await leerItems(otra, r.dataset_id!)).total, 0);
});

await prueba("tokens: solo se guarda el hash y resuelve la organización correcta", async () => {
  const t = await crearToken(org, "prueba");
  assert.match(t, /^cap_/);
  assert.equal(await orgDeToken(`Bearer ${t}`), org);
  assert.equal(await orgDeToken(`Bearer ${t}x`), null);
  assert.equal(await orgDeToken(null), null);
  const guardado = (await pool.query("SELECT hash FROM saas_tokens WHERE organizacion_id=$1", [org])).rows[0].hash;
  assert.ok(!guardado.includes(t));
});

await prueba("CSV: columnas unidas y objetos como JSON", async () => {
  const f = filasCsv([{ a: 1, b: { x: 1 } }, { a: 2, c: "z" }]);
  assert.deepEqual(f, [["a", "b", "c"], [1, '{"x":1}', null], [2, null, "z"]]);
});

  // ---------- Webhooks ----------
  const recibidos: { url: string; headers: http.IncomingHttpHeaders; cuerpo: string }[] = [];
  let modo: "ok" | "500" | "302" = "ok";
  const receptor = http.createServer((q, r) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", () => {
      recibidos.push({ url: q.url!, headers: q.headers, cuerpo: b });
      if (modo === "500") return void r.writeHead(500).end("boom");
      if (modo === "302") return void r.writeHead(302, { Location: "http://127.0.0.1:1/interno" }).end();
      r.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((ok) => receptor.listen(0, "127.0.0.1", ok));
  const urlHook = `http://127.0.0.1:${(receptor.address() as any).port}/hook`;
  const procesar = async (o = org) => { const e = await reclamarEnvios(o); await Promise.all(e.map((x) => entregar(o, x))); return e.length; };
  const adelantar = (o = org) => withOrg(o, (c) => c.query("UPDATE saas_webhook_envios SET siguiente_intento = now() - interval '1 second' WHERE estado='pendiente'"));

  await prueba("webhook: se envía al terminar el run, firmado y con el contenido del run", async () => {
    const w = await crearWebhook(org, urlHook, ["RUN.SUCCEEDED", "RUN.FAILED"], null);
    assert.match(w.secreto, /^whsec_/);
    recibidos.length = 0;
    const r = await lanzar("web-scraper", { url: base + "/" });
    assert.equal(await procesar(), 1);
    assert.equal(recibidos.length, 1);
    const { headers, cuerpo } = recibidos[0];
    const [t, v1] = String(headers["x-captia-signature"]).split(",").map((x) => x.split("=")[1]);
    assert.equal(v1, createHmac("sha256", w.secreto).update(`${t}.${cuerpo}`).digest("hex"));
    assert.equal(firmar(w.secreto, Number(t), cuerpo), v1);
    const d = JSON.parse(cuerpo);
    assert.equal(d.evento, "RUN.SUCCEEDED");
    assert.equal(d.run.id, r.id);
    assert.equal(d.run.datasetId, r.dataset_id);
    assert.equal((await enviosDe(org, w.id))[0].estado, "entregado");
  });

  await prueba("webhook: no se reenvía lo ya entregado y el filtro de actor funciona", async () => {
    assert.equal(await procesar(), 0);
    const w2 = await crearWebhook(org, urlHook, ["RUN.SUCCEEDED"], "web-map");
    recibidos.length = 0;
    await lanzar("web-scraper", { url: base + "/" }); // el hook de web-map no debe enterarse
    await procesar();
    assert.equal((await enviosDe(org, w2.id)).length, 0);
    assert.equal(recibidos.length, 1); // solo el hook general
  });

  await prueba("webhook: si el servidor falla se reintenta con espera y acaba en «fallido» tras 5 intentos", async () => {
    await withOrg(org, (c) => c.query("DELETE FROM saas_webhooks"));
    const w = await crearWebhook(org, urlHook, ["RUN.FAILED"], null);
    modo = "500";
    await lanzar("web-scraper", { url: base + "/no-existe" }); // FAILED → evento
    await procesar();
    let e = (await enviosDe(org, w.id))[0];
    assert.deepEqual([e.estado, e.intentos, e.codigo], ["pendiente", 1, 500]);
    assert.equal(await procesar(), 0, "todavía no toca reintentar");
    for (let i = 2; i <= 5; i++) { await adelantar(); await procesar(); }
    e = (await enviosDe(org, w.id))[0];
    assert.deepEqual([e.estado, e.intentos], ["fallido", 5]);
    await adelantar();
    assert.equal(await procesar(), 0, "un envío fallido no se reintenta más");
    modo = "ok";
  });

  await prueba("webhook: una redirección cuenta como fallo (no se sigue)", async () => {
    modo = "302";
    const w = (await listarWebhooks(org))[0];
    await encolarPrueba(org, w.id);
    await procesar();
    const e = (await enviosDe(org, w.id))[0];
    assert.equal(e.estado, "pendiente");
    assert.equal(e.codigo, 302);
    modo = "ok";
    await adelantar();
    await procesar();
    assert.equal((await enviosDe(org, w.id))[0].estado, "entregado");
  });

  await prueba("webhook: URL no válida, sin eventos y aislamiento entre organizaciones", async () => {
    await assert.rejects(crearWebhook(org, "ftp://x.com", ["RUN.FAILED"], null), /URL no válida/);
    await assert.rejects(crearWebhook(org, urlHook, [], null), /evento/);
    await assert.rejects(crearWebhook(org, urlHook, ["OTRO"], null), /evento/);
    assert.equal((await listarWebhooks(otra)).length, 0);
    assert.equal(await encolarPrueba(otra, (await listarWebhooks(org))[0].id), false);
  });

  // ---------- Programaciones ----------
  await prueba("programación: valida frecuencia y entrada", async () => {
    await assert.rejects(crearProgramacion(org, "web-scraper", { url: base }, 30, ""), /frecuencia/);
    await assert.rejects(crearProgramacion(org, "web-scraper", { url: "" }, 60, ""), /url/);
    await assert.rejects(crearProgramacion(org, "nada", {}, 60, ""), /no existe/);
  });

  await prueba("programación: dispara al vencer, no apila runs y sigue cuando el anterior termina", async () => {
    const p = await crearProgramacion(org, "web-scraper", { url: base + "/" }, 60, "diaria");
    const vence = () => withOrg(org, (c) => c.query("UPDATE saas_programaciones SET siguiente = now() - interval '1 second' WHERE id=$1", [p.id]));
    const delProg = async () => (await withOrg(org, (c) => c.query("SELECT id, estado, origen FROM saas_runs WHERE programacion_id=$1 ORDER BY creado_en", [p.id]))).rows;
    assert.equal(await dispararProgramaciones(otra), 0, "otra organización no la ve");
    assert.equal(await dispararProgramaciones(org), 1);
    assert.equal(await dispararProgramaciones(org), 0, "aún no vence");
    await vence();
    assert.equal(await dispararProgramaciones(org), 0, "el run anterior sigue en cola: se salta");
    const runs = await delProg();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].origen, "schedule");
    await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='SUCCEEDED' WHERE id=$1", [runs[0].id]));
    await vence();
    assert.equal(await dispararProgramaciones(org), 1);
    assert.equal((await delProg()).length, 2);
    // en pausa no dispara
    await withOrg(org, (c) => c.query("UPDATE saas_programaciones SET activa=false WHERE id=$1", [p.id]));
    await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='SUCCEEDED' WHERE programacion_id=$1", [p.id]));
    await vence();
    assert.equal(await dispararProgramaciones(org), 0);
    assert.equal((await listarProgramaciones(org)).length, 1);
  });

  receptor.close();
await pool.query("DELETE FROM saas_organizaciones WHERE id = ANY($1)", [[org, otra]]);
srv.close();
await pool.end();
console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
process.exit(fallos ? 1 : 0);

}
main().catch((e) => { console.error(e); process.exit(1); });
