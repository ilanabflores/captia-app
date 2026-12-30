// Prueba de extremo a extremo con base de datos real (usar una base de PRUEBAS, no la de producción).
// DATABASE_URL=... npx tsx worker/test-ciclo.ts
import http from "node:http";
import net from "node:net";
import assert from "node:assert/strict";

process.env.PERMITIR_HOSTS_PRIVADOS = "1";
process.env.SCRAPER_RETARDO_MS = "0";

// Servidor SMTP mínimo, para comprobar que los avisos por email salen
const correos: string[] = [];
const smtp = net.createServer((s) => {
  let datos = false, cuerpo = "";
  s.write("220 prueba\r\n");
  s.on("data", (b) => {
    if (datos) {
      cuerpo += b.toString();
      if (/\r\n\.\r\n$/.test(cuerpo)) { correos.push(cuerpo); cuerpo = ""; datos = false; s.write("250 ok\r\n"); }
      return;
    }
    const cmd = b.toString().toUpperCase();
    if (cmd.startsWith("DATA")) { datos = true; s.write("354 sigue\r\n"); }
    else if (cmd.startsWith("QUIT")) s.end("221 adios\r\n");
    else s.write("250 ok\r\n");
  });
});

let precio = "99,90";
let demora = 0; // ms que tarda la web en responder (para forzar que dos scrapers lean a la vez)
const servidor = http.createServer(async (req, res) => {
  if (demora && req.url !== "/robots.txt") await new Promise((r) => setTimeout(r, demora));
  if (req.url === "/robots.txt") return void res.writeHead(404).end();
  if (req.url === "/sitemap.xml") {
    const b = `http://${req.headers.host}`;
    return void res.writeHead(200, { "Content-Type": "application/xml" }).end(`<?xml version="1.0"?><sitemapindex><sitemap><loc>${b}/sitemap_products_1.xml</loc></sitemap></sitemapindex>`);
  }
  if (req.url === "/sitemap_products_1.xml") {
    const b = `http://${req.headers.host}`;
    return void res.writeHead(200, { "Content-Type": "application/xml" }).end(`<?xml version="1.0"?><urlset><url><loc>${b}/</loc></url><url><loc>${b}/products/uno</loc></url><url><loc>${b}/products/dos</loc></url><url><loc>https://otra-web.example/products/ajeno</loc></url></urlset>`);
  }
  if (req.url === "/bloq") return void res.writeHead(403).end("no");
  res.writeHead(200, { "Content-Type": "text/html" }).end(
    `<html><head><meta name="description" content="Tienda de cafeteras y accesorios para el hogar"></head><body><a href="tel:+34910000222">tel</a><a href="/tarifas">Tarifas</a><h1 class="titulo">Cafetera X</h1><span class="precio">${precio} €</span><span class="valoracion">4,5</span><span class="resenas">120</span></body></html>`
  );
});

async function main() {
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String((smtp.address() as { port: number }).port);
  process.env.SMTP_USER = "";
  process.env.MAIL_FROM = "captia@example.test";
  const base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const { pool, withOrg } = await import("../src/lib/db");
  const { ejecutarCiclo } = await import("./ciclo");

  const A = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('Test A') RETURNING id")).rows[0].id;
  const B = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('Test B') RETURNING id")).rows[0].id;

  await pool.query("INSERT INTO saas_usuarios (organizacion_id, email, password_hash) VALUES ($1,$2,'x')", [A, `ciclo-${A}@example.test`]);

  const compA = await withOrg(A, async (c) => {
    const k = (await c.query("INSERT INTO saas_competidores (organizacion_id, nombre, web) VALUES ($1,'Comp A',$2) RETURNING id", [A, base])).rows[0].id;
    await c.query("INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url) VALUES ($1,$2,'producto',$3)", [A, k, base + "/p"]);
    await c.query("INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url) VALUES ($1,$2,'web',$3)", [A, k, base + "/bloq"]);
    return k;
  });

  await ejecutarCiclo();
  const m1 = await withOrg(A, async (c) => (await c.query("SELECT tipo, valor_num FROM saas_metricas WHERE competidor_id=$1 ORDER BY tipo", [compA])).rows);
  assert.deepEqual(m1.map((r) => r.tipo), ["precio", "resenas", "valoracion"]);
  assert.equal(Number(m1.find((r) => r.tipo === "precio")!.valor_num), 99.9);

  const estados = await withOrg(A, async (c) => (await c.query("SELECT tipo, ultimo_estado FROM saas_fuentes ORDER BY tipo")).rows);
  assert.deepEqual(estados, [{ tipo: "producto", ultimo_estado: "ok" }, { tipo: "web", ultimo_estado: "bloqueado" }]);

  assert.equal(correos.length, 0, "la primera lectura no debe mandar ningún email");

  // Segundo ciclo con precio distinto: debe crear alerta de cambio de precio
  precio = "79,90";
  await pool.query("UPDATE saas_fuentes SET ultima_ejecucion = now() - interval '8 days'"); // sin RLS visible: owner con FORCE → afecta 0 filas
  await withOrg(A, async (c) => void (await c.query("UPDATE saas_fuentes SET ultima_ejecucion = now() - interval '8 days'")));
  await ejecutarCiclo();
  const alertas = await withOrg(A, async (c) => (await c.query("SELECT descripcion FROM saas_alertas")).rows);
  assert.ok(alertas.some((a) => /cambió de 99.9 a 79.9/.test(a.descripcion)), "debe haber alerta de precio: " + JSON.stringify(alertas));

  assert.equal(correos.length, 1, "un cambio de precio debe mandar un email");
  assert.match(correos[0], new RegExp(`To: ciclo-${A}@example.test`, "i"));

  // Dos scrapers a la vez (dos réplicas, un despliegue que solapa): cada fuente se lee una sola vez
  await withOrg(A, async (c) => void (await c.query("UPDATE saas_fuentes SET ultima_ejecucion = now() - interval '8 days'")));
  const lecturas = () => withOrg(A, async (c) => (await c.query("SELECT count(*)::int AS n FROM saas_snapshots")).rows[0].n as number);
  const antesDobles = await lecturas();
  demora = 300;
  await Promise.all([ejecutarCiclo(), ejecutarCiclo()]);
  demora = 0;
  assert.equal((await lecturas()) - antesDobles, 1, "con dos scrapers a la vez, la fuente de producto se lee una sola vez");

  // Descubrimiento: con solo la portada, encuentra los productos del sitemap y lee sus precios en el mismo ciclo
  const C = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('Test C') RETURNING id")).rows[0].id;
  await withOrg(C, async (c) => {
    const k = (await c.query("INSERT INTO saas_competidores (organizacion_id, nombre, web) VALUES ($1,'Comp C',$2) RETURNING id", [C, base + "/"])).rows[0].id;
    await c.query("INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url) VALUES ($1,$2,'web',$3)", [C, k, base + "/"]);
  });
  await ejecutarCiclo();
  const deC = await withOrg(C, async (c) => ({
    productos: (await c.query("SELECT url, ultimo_estado FROM saas_fuentes WHERE tipo = 'producto' ORDER BY url")).rows,
    precios: (await c.query("SELECT count(*)::int AS n FROM saas_metricas WHERE tipo = 'precio'")).rows[0].n,
  }));
  assert.deepEqual(deC.productos, [
    { url: base + "/products/dos", ultimo_estado: "ok" },
    { url: base + "/products/uno", ultimo_estado: "ok" },
  ]);
  assert.equal(deC.precios, 2);
  const fichaC = await withOrg(C, async (c) => ({
    analisis: (await c.query("SELECT propuesta_valor, servicios FROM saas_analisis")).rows,
    tarifas: (await c.query("SELECT ultimo_estado FROM saas_fuentes WHERE tipo = 'web' AND url = $1", [base + "/tarifas"])).rows,
  }));
  assert.equal(fichaC.analisis.length, 1);
  assert.equal(fichaC.analisis[0].propuesta_valor, "Tienda de cafeteras y accesorios para el hogar");
  assert.deepEqual(JSON.parse(fichaC.analisis[0].servicios).telefonos, ["+34910000222"]);
  assert.deepEqual(fichaC.tarifas, [{ ultimo_estado: "ok" }], "la página de tarifas se descubre y se lee en el mismo ciclo");
  await pool.query("DELETE FROM saas_organizaciones WHERE id = $1", [C]);

  // Aislamiento: la organización B no ve nada de A
  const vistoPorB = await withOrg(B, async (c) => (await c.query("SELECT (SELECT count(*) FROM saas_metricas) m, (SELECT count(*) FROM saas_alertas) a, (SELECT count(*) FROM saas_competidores) c")).rows[0]);
  assert.deepEqual({ m: Number(vistoPorB.m), a: Number(vistoPorB.a), c: Number(vistoPorB.c) }, { m: 0, a: 0, c: 0 });

  // Limpieza
  await pool.query("DELETE FROM saas_organizaciones WHERE id = ANY($1)", [[A, B]]);
  console.log("✓ Ciclo completo: precios guardados, bloqueo detectado, alerta de cambio de precio y aislamiento entre organizaciones");
  servidor.close();
  smtp.close();
  await pool.end();
}
main().catch(async (e) => {
  console.error("✗ Fallo:", e);
  servidor.close();
  process.exit(1);
});
