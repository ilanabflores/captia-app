// Pruebas del buscador de empresas, el seguimiento de redes y los insights, con base de pruebas y APIs simuladas:
// DATABASE_URL=<base de pruebas> npx tsx worker/test-empresas.ts
import assert from "node:assert/strict";
import http from "node:http";
import { pool, withOrg } from "../src/lib/db";
import { agruparMarcas, buscarEmpresas, patron, type Local } from "../src/lib/empresas";
import { calcularInsights, type Entrada } from "../src/lib/insights";
import { analizarPerfil, consultarPublicaciones } from "../src/lib/redes";
import { leerSeguimiento, refrescarRedes } from "../src/lib/seguimiento";

let fallos = 0;
const prueba = async (n: string, f: () => Promise<void> | void) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };
const d = (s: string) => new Date(s);
const AHORA = d("2026-12-18T12:00:00Z");
const vacio = (): Entrada => ({ precios: [], seguidores: {}, publicaciones: {}, valoracion: [], resenas: [], ahora: AHORA });

// ---------- APIs simuladas ----------
let seguidores = 1000;
let videos = ["v-viejo-001"];
const api = http.createServer((rq, rs) => {
  const u = new URL(rq.url!, "http://x");
  const json = (s: number, o: unknown) => rs.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(o));
  if (u.pathname === "/youtube/v3/channels") {
    if (u.searchParams.get("part")?.includes("contentDetails")) return json(200, { items: [{ contentDetails: { relatedPlaylists: { uploads: "UUuploadsplaylist01" } } }] });
    return json(200, { items: [{ snippet: { title: "Canal" }, statistics: { subscriberCount: String(seguidores), videoCount: String(videos.length), viewCount: "5000" } }] });
  }
  if (u.pathname === "/youtube/v3/playlistItems") return json(200, { items: videos.map((v, i) => ({ snippet: { title: `Vídeo ${v}`, publishedAt: `2026-12-1${i}T10:00:00Z` }, contentDetails: { videoId: v, videoPublishedAt: `2026-12-1${i}T10:00:00Z` } })) });
  if (u.pathname === "/youtube/v3/videos") return json(200, { items: u.searchParams.get("id")!.split(",").map((id) => ({ id, statistics: { viewCount: "100", likeCount: "7", commentCount: "2" } })) });
  if (u.pathname === "/17841400000001") {
    if (!/username\(cafecentral\)/.test(u.searchParams.get("fields") ?? "")) return json(400, { error: { message: "x" } });
    return json(200, { business_discovery: { followers_count: 500, follows_count: 10, media_count: 3, media: { data: [{ caption: "Nuevo menú de otoño", timestamp: "2026-12-16T09:00:00+0000", like_count: 40, comments_count: 3, permalink: "https://www.instagram.com/p/AAA/" }] } } });
  }
  json(404, {});
});

async function main() {
  await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  process.env.YOUTUBE_API_BASE_URL = base;
  process.env.INSTAGRAM_API_BASE_URL = base;

  // ---------- Insights (puros) ----------
  await prueba("insights: precio que sube o baja, con porcentaje, y precios sin cambios no dicen nada", () => {
    const e = vacio();
    e.precios = [
      { producto: "Latte", moneda: "EUR", puntos: [{ valor: 2.5, fecha: d("2026-12-01T00:00:00Z") }, { valor: 2.8, fecha: d("2026-12-15T00:00:00Z") }] },
      { producto: "Té", moneda: "EUR", puntos: [{ valor: 3, fecha: d("2026-12-01T00:00:00Z") }, { valor: 3, fecha: d("2026-12-15T00:00:00Z") }] },
      { producto: "Viejo", moneda: "EUR", puntos: [{ valor: 1, fecha: d("2026-01-01T00:00:00Z") }, { valor: 2, fecha: d("2026-01-15T00:00:00Z") }] },
    ];
    const i = calcularInsights(e);
    assert.equal(i.length, 1, "solo el cambio reciente");
    assert.match(i[0].texto, /Latte: subió de 2,5 € a 2,8 € \(\+12 %\)/);
    assert.equal(i[0].gravedad, "importante");
  });

  await prueba("insights: seguidores (ruido ignorado, salto grande es importante) y publicaciones nuevas", () => {
    const e = vacio();
    e.seguidores = {
      instagram: [{ valor: 1000, fecha: d("2026-12-10T00:00:00Z") }, { valor: 1100, fecha: d("2026-12-17T00:00:00Z") }],
      youtube: [{ valor: 5000, fecha: d("2026-12-10T00:00:00Z") }, { valor: 5003, fecha: d("2026-12-17T00:00:00Z") }],
    };
    e.publicaciones = { instagram: { fechaActual: d("2026-12-17T00:00:00Z"), actual: [{ texto: "Menú nuevo", fecha: "2026-12-16T00:00:00Z", url: "https://i/1", meGusta: 40, comentarios: 1 }, { texto: "Vieja", fecha: "2026-12-01T00:00:00Z", url: "https://i/0", meGusta: 1, comentarios: 0 }], anterior: [{ texto: "Vieja", fecha: "2026-12-01T00:00:00Z", url: "https://i/0", meGusta: 1, comentarios: 0 }] } };
    const t = calcularInsights(e).map((x) => x.texto);
    assert.ok(t.some((x) => /Instagram: \+100 seguidores \(\+10 %\)/.test(x)), t.join("|"));
    assert.ok(!t.some((x) => /YouTube/.test(x)), "+3 seguidores es ruido");
    assert.ok(t.some((x) => /Nueva publicación en Instagram: «Menú nuevo» · 40 me gusta/.test(x)));
    assert.equal(t.filter((x) => /Nueva publicación/.test(x)).length, 1, "la vieja no es nueva");
    assert.equal(calcularInsights(e)[0].gravedad, "importante", "lo importante primero");
  });

  await prueba("insights: nota de Google, reseñas nuevas, sin primera lectura no hay «nuevas» y vacío no inventa", () => {
    const e = vacio();
    e.valoracion = [{ valor: 4.6, fecha: d("2026-12-01T00:00:00Z") }, { valor: 4.4, fecha: d("2026-12-15T00:00:00Z") }];
    e.resenas = [{ valor: 100, fecha: d("2026-12-01T00:00:00Z") }, { valor: 130, fecha: d("2026-12-15T00:00:00Z") }];
    e.publicaciones = { youtube: { fechaActual: AHORA, actual: [{ texto: "a", fecha: "2026-12-17T00:00:00Z", url: "u", meGusta: null, comentarios: null }] } };
    const t = calcularInsights(e).map((x) => x.texto);
    assert.ok(t.some((x) => /nota en Google bajó de 4,6 a 4,4/.test(x)));
    assert.ok(t.some((x) => /30 reseñas nuevas/.test(x)));
    assert.ok(!t.some((x) => /Nueva publicación/.test(x)), "sin lectura anterior no se puede saber qué es nuevo");
    assert.deepEqual(calcularInsights(vacio()), []);
  });

  await prueba("insights: actividad (sin publicar en 2 semanas / muy activo)", () => {
    const e = vacio();
    const p = (f: string) => ({ texto: "x", fecha: f, url: f, meGusta: null, comentarios: null });
    e.publicaciones = {
      instagram: { fechaActual: AHORA, actual: [p("2026-10-01T00:00:00Z"), p("2026-09-01T00:00:00Z"), p("2026-08-01T00:00:00Z")] },
      youtube: { fechaActual: AHORA, actual: ["12", "13", "14", "15", "16"].map((x) => p(`2026-12-${x}T00:00:00Z`)) },
    };
    const t = calcularInsights(e).map((x) => x.texto);
    assert.ok(t.some((x) => /Instagram: sin publicaciones en las últimas 2 semanas/.test(x)));
    assert.ok(t.some((x) => /YouTube: muy activo, 5 publicaciones/.test(x)));
  });

  // ---------- Publicaciones por API ----------
  const claves = { youtube: "K", instagramToken: "T", instagramId: "17841400000001" };
  await prueba("publicaciones: YouTube (3 llamadas, con vistas y me gusta) e Instagram (caption, fecha, enlace)", async () => {
    const yt = await consultarPublicaciones(analizarPerfil("https://www.youtube.com/@Canal")!, claves, 5);
    assert.deepEqual([yt.length, yt[0].texto, yt[0].vistas, yt[0].meGusta, yt[0].url], [1, "Vídeo v-viejo-001", 100, 7, "https://www.youtube.com/watch?v=v-viejo-001"]);
    const ig = await consultarPublicaciones(analizarPerfil("https://www.instagram.com/cafecentral")!, claves, 5);
    assert.deepEqual([ig[0].texto, ig[0].meGusta, ig[0].url, ig[0].fecha], ["Nuevo menú de otoño", 40, "https://www.instagram.com/p/AAA/", "2026-12-16T09:00:00.000Z"]);
  });

  await prueba("publicaciones: sin clave, sin API, cuenta no profesional o API caída devuelven [] sin lanzar", async () => {
    assert.deepEqual(await consultarPublicaciones(analizarPerfil("https://www.youtube.com/@Canal")!, {}, 5), []);
    assert.deepEqual(await consultarPublicaciones(analizarPerfil("https://www.facebook.com/algo")!, claves, 5), []);
    assert.deepEqual(await consultarPublicaciones(analizarPerfil("https://www.instagram.com/personal")!, claves, 5), []);
    process.env.YOUTUBE_API_BASE_URL = "http://127.0.0.1:1";
    assert.deepEqual(await consultarPublicaciones(analizarPerfil("https://www.youtube.com/@Canal")!, claves, 5), []);
    process.env.YOUTUBE_API_BASE_URL = base;
  });

  // ---------- Buscador ----------
  await prueba("buscador: patrón LIKE escapa comodines y quita tildes", () => {
    assert.equal(patron("Café_50%"), "%cafe\\_50\\%%");
    assert.equal(patron("a\\b"), "%a\\\\b%");
  });

  await prueba("buscador: agrupar por marca, web más repetida, redes y teléfonos sin repetir, más locales primero", () => {
    const l = (id: number, nombre: string, web: string | null, tel: string[] = [], redes: Record<string, string> = {}): Local => ({ idLocal: id, nombre, direccion: "", distrito: "", barrio: "", actividad: "ROPA", lat: 0, lon: 0, web, telefonos: tel, emails: [], redes, cruce: null });
    const m = agruparMarcas([l(1, "ZARA", "https://zara.com/"), l(2, "Zara", "https://zara.com/", ["+34911"], { instagram: "https://i/zara" }), l(3, "ZARA", "https://otra.com/", ["+34911"]), l(4, "Mango", null)]);
    assert.deepEqual(m.map((x) => [x.clave, x.locales.length]), [["zara", 3], ["mango", 1]]);
    assert.deepEqual([m[0].web, m[0].telefonos, m[0].redes], ["https://zara.com/", ["+34911"], { instagram: "https://i/zara" }]);
  });

  await prueba("buscador: ranking por encaje (igual, empieza por, palabra, contiene) y después por nº de locales", () => {
    const l = (id: number, nombre: string): Local => ({ idLocal: id, nombre, direccion: "", distrito: "", barrio: "", actividad: "", lat: 0, lon: 0, web: null, telefonos: [], emails: [], redes: {}, cruce: null });
    const m = agruparMarcas([l(1, "CEIP CIUDAD DE ZARAGOZA"), l(2, "CEIP CIUDAD DE ZARAGOZA"), l(3, "CEIP CIUDAD DE ZARAGOZA"), l(4, "ZARA HOME"), l(5, "ZARA HOME"), l(6, "ZARA"), l(7, "BAR LA ZARA")], "zara");
    assert.deepEqual(m.map((x) => x.nombre), ["ZARA", "ZARA HOME", "BAR LA ZARA", "CEIP CIUDAD DE ZARAGOZA"]);
  });

  const org = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('test-empresas') RETURNING id")).rows[0].id as string;
  const otra = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('otra-empresas') RETURNING id")).rows[0].id as string;

  await prueba("buscador con base de datos: cruza con OSM, ignora cerrados, no confunde Zara con Zara Home y tolera comodines", async () => {
    await pool.query("TRUNCATE saas_censo_locales, saas_osm_poi");
    const ins = (id: number, rot: string, lat: number, lon: number, sit = "Abierto") => pool.query(
      `INSERT INTO saas_censo_locales (id_local,id_epigrafe,rotulo,distrito,distrito_n,barrio,direccion,lat,lon,situacion,seccion,division_id,division,epigrafe,texto_n,rotulo_n,carga)
       VALUES ($1,'1',$2,'CENTRO','centro','SOL','CALLE X, 1',$3,$4,$5,'COMERCIO','47','COMERCIO','ROPA','ropa',lower($2),now())`, [id, rot, lat, lon, sit]);
    await ins(1, "ZARA", 40.42, -3.70); await ins(2, "ZARA HOME", 40.43, -3.70); await ins(3, "ZARA", 40.44, -3.70, "Cerrado"); await ins(4, "ZARAGOZA TAPAS", 40.45, -3.70); await ins(5, "ZARA", 40.46, -3.70);
    const poi = (id: number, nom: string, lat: number, lon: number, web: string) => pool.query(
      `INSERT INTO saas_osm_poi (osm_tipo,osm_id,nombre,nombre_n,categoria,lat,lon,web,telefono,redes,carga) VALUES ('node',$1,$2,lower($2),'shop=clothes',$3,$4,$5,'+34911111111','{"instagram":"https://www.instagram.com/zara"}',now())`, [id, nom, lat, lon, web]);
    await poi(1, "Zara", 40.42, -3.70, "https://www.zara.com/es/"); await poi(2, "Zara Home", 40.43, -3.70, "https://www.zarahome.com/");
    const r = await buscarEmpresas("zara");
    const zara = r.marcas.find((m) => m.clave === "zara")!;
    assert.equal(zara.locales.length, 2, "el cerrado no sale");
    assert.equal(zara.cruzados, 1, "solo uno tiene punto en OSM");
    assert.equal(zara.web, "https://www.zara.com/es/");
    assert.equal(zara.redes.instagram, "https://www.instagram.com/zara");
    assert.equal(r.marcas.find((m) => m.clave === "zara home")!.web, "https://www.zarahome.com/", "Zara Home no se mezcla con Zara");
    assert.ok(r.marcas.some((m) => m.clave === "zaragoza tapas"), "contiene «zara»");
    assert.equal((await buscarEmpresas("%")).total, 0, "el comodín se escapa");
    assert.equal((await buscarEmpresas("z")).total, 0, "mínimo 2 letras");
    assert.equal((await buscarEmpresas("zara'; DROP TABLE saas_osm_poi;--")).total, 0);
    assert.equal(Number((await pool.query("SELECT count(*) FROM saas_osm_poi")).rows[0].count), 2, "la inyección no hizo nada");
    assert.equal((await buscarEmpresas("zara", 1)).recortado, true);
  });

  // ---------- Seguimiento de redes ----------
  const comp = (await withOrg(org, (c) => c.query("INSERT INTO saas_competidores (organizacion_id, nombre, web) VALUES ($1,'Café Central','https://cafecentral.es/') RETURNING id", [org]))).rows[0].id as string;
  await withOrg(org, (c) => c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, valor_texto) VALUES ($1,$2,'redes',$3)", [org, comp, JSON.stringify({ youtube: "https://www.youtube.com/@Canal", instagram: "https://www.instagram.com/cafecentral", facebook: "https://www.facebook.com/cafecentral" })]));

  await prueba("seguimiento: guarda seguidores y publicaciones de cada red con API, y deja Facebook solo identificado", async () => {
    const r = await refrescarRedes(org, comp, claves);
    assert.deepEqual(r.map((x) => [x.red, x.seguidores]).sort(), [["facebook", null], ["instagram", 500], ["youtube", 1000]]);
    assert.match(r.find((x) => x.red === "facebook")!.nota ?? "", /Facebook/);
    const s = await withOrg(org, (c) => leerSeguimiento(c, comp));
    assert.deepEqual(Object.keys(s.seguidores).sort(), ["instagram", "youtube"]);
    assert.equal(s.publicaciones.instagram.actual[0].texto, "Nuevo menú de otoño");
  });

  await prueba("seguimiento: repetir enseguida con los mismos datos no duplica filas", async () => {
    await refrescarRedes(org, comp, claves);
    const n = (await withOrg(org, (c) => c.query("SELECT count(*) FROM saas_metricas WHERE tipo IN ('seguidores','publicaciones') AND competidor_id=$1", [comp]))).rows[0].count;
    assert.equal(Number(n), 4, "2 de seguidores + 2 de publicaciones (YouTube e Instagram): sin copias");
  });

  await prueba("seguimiento: si cambian los datos se guarda la nueva lectura y los insights lo cuentan", async () => {
    seguidores = 1200; videos = ["v-viejo-001", "v-nuevo-002"];
    await refrescarRedes(org, comp, claves);
    const s = await withOrg(org, (c) => leerSeguimiento(c, comp));
    assert.deepEqual(s.seguidores.youtube.map((p) => p.valor), [1000, 1200]);
    const t = calcularInsights({ precios: [], ...s }).map((x) => x.texto);
    assert.ok(t.some((x) => /YouTube: \+200 seguidores \(\+20 %\)/.test(x)), t.join(" | "));
    assert.ok(t.some((x) => /Nueva publicación en YouTube: «Vídeo v-nuevo-002»/.test(x)), t.join(" | "));
  });

  await prueba("seguimiento: sin claves no pide nada y no rompe; otra organización no ve estos datos (RLS)", async () => {
    const antes = Number((await withOrg(org, (c) => c.query("SELECT count(*) FROM saas_metricas WHERE competidor_id=$1", [comp]))).rows[0].count);
    const r = await refrescarRedes(org, comp, {});
    assert.ok(r.every((x) => x.seguidores == null));
    assert.equal(Number((await withOrg(org, (c) => c.query("SELECT count(*) FROM saas_metricas WHERE competidor_id=$1", [comp]))).rows[0].count), antes);
    const ajeno = await withOrg(otra, (c) => leerSeguimiento(c, comp));
    assert.deepEqual([Object.keys(ajeno.seguidores).length, Object.keys(ajeno.publicaciones).length], [0, 0]);
  });

  await pool.query("DELETE FROM saas_organizaciones WHERE id = ANY($1)", [[org, otra]]);
  await pool.query("TRUNCATE saas_censo_locales, saas_osm_poi");
  api.close();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
  await pool.end();
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
