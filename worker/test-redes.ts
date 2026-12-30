// Pruebas del Actor de perfiles de redes con YouTube e Instagram simulados (sin claves reales ni base de datos):
// npx tsx worker/test-redes.ts
import assert from "node:assert/strict";
import http from "node:http";
import { analizarPerfil, consultarPerfil } from "../src/lib/redes";
import { contextoMemoria } from "../src/lib/plataforma";
import { perfilesRedes } from "./actors/perfiles-redes";

let fallos = 0;
const prueba = async (n: string, f: () => Promise<void> | void) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };

const visitas: string[] = [];
let modo: "ok" | "403" | "400" = "ok";
const api = http.createServer((rq, rs) => {
  visitas.push(rq.url!);
  const u = new URL(rq.url!, "http://x");
  const json = (s: number, o: unknown) => rs.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(o));
  if (modo === "403") return json(403, { error: { message: "quota" } });
  if (u.pathname === "/youtube/v3/channels") {
    const h = u.searchParams.get("forHandle"), id = u.searchParams.get("id");
    if (h === "@Oculto") return json(200, { items: [{ snippet: { title: "Oculto" }, statistics: { hiddenSubscriberCount: true, subscriberCount: "0", videoCount: "3", viewCount: "10" } }] });
    if (h === "@Google" || id) return json(200, { items: [{ snippet: { title: "Google", description: "Canal", country: "US", publishedAt: "2005-09-01T00:00:00Z" }, statistics: { subscriberCount: "12345678", videoCount: "5000", viewCount: "999999999" } }] });
    return json(200, { pageInfo: {} });
  }
  if (/^\/17841400000001$/.test(u.pathname)) {
    if (modo === "400" || !/username\(hotel_mediodia\)/.test(u.searchParams.get("fields") ?? "")) return json(400, { error: { message: "Invalid user id" } });
    return json(200, { business_discovery: { username: "hotel_mediodia", name: "Hotel Mediodía", biography: "Hotel en Madrid", website: "https://www.mediodiahotel.com/", followers_count: 4321, follows_count: 100, media_count: 250 } });
  }
  json(404, {});
});

async function main() {
  await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  process.env.YOUTUBE_API_BASE_URL = base;
  process.env.INSTAGRAM_API_BASE_URL = base;
  const claves = { youtube: "YT-KEY", instagramToken: "IG-TOKEN", instagramId: "17841400000001" };

  await prueba("URLs: reconoce cada red, normaliza y quita parámetros y @", () => {
    const c = (u: string) => { const p = analizarPerfil(u); return p && [p.red, p.usuario, p.url]; };
    assert.deepEqual(c("https://www.instagram.com/hotel_mediodia/?hl=es"), ["instagram", "hotel_mediodia", "https://www.instagram.com/hotel_mediodia"]);
    assert.deepEqual(c("instagram.com/Hotel.Mediodia"), ["instagram", "Hotel.Mediodia", "https://www.instagram.com/Hotel.Mediodia"]);
    assert.deepEqual(c("https://es-es.facebook.com/HotelMediodia/"), ["facebook", "HotelMediodia", "https://www.facebook.com/HotelMediodia"]);
    assert.deepEqual(c("https://www.facebook.com/profile.php?id=100012345678"), ["facebook", "100012345678", "https://www.facebook.com/profile.php?id=100012345678"]);
    assert.deepEqual(c("https://www.tiktok.com/@cafe.central?lang=es"), ["tiktok", "cafe.central", "https://www.tiktok.com/@cafe.central"]);
    assert.deepEqual(c("https://twitter.com/cafecentral"), ["x", "cafecentral", "https://x.com/cafecentral"]);
    assert.deepEqual(c("https://www.youtube.com/@Google/videos"), ["youtube", "Google", "https://www.youtube.com/@Google"]);
    assert.deepEqual(c("https://www.youtube.com/channel/UCK8sQmJBp8GCxrOtXWBpyEA"), ["youtube", "UCK8sQmJBp8GCxrOtXWBpyEA", "https://www.youtube.com/channel/UCK8sQmJBp8GCxrOtXWBpyEA"]);
    assert.deepEqual(c("https://www.linkedin.com/company/hotel-mediodia/about"), ["linkedin", "hotel-mediodia", "https://www.linkedin.com/company/hotel-mediodia"]);
    assert.equal(analizarPerfil("@cafe", "instagram")?.url, "https://www.instagram.com/cafe");
    assert.equal(analizarPerfil("@cafe", "tiktok")?.url, "https://www.tiktok.com/@cafe");
  });

  await prueba("URLs: lo que no es un perfil se rechaza (publicaciones, compartir, otros sitios, esquemas raros)", () => {
    for (const malo of ["https://www.instagram.com/p/Cabc123/", "https://www.instagram.com/reel/xyz/", "https://www.facebook.com/sharer/sharer.php?u=x", "https://www.facebook.com/", "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=abc", "https://www.linkedin.com/feed/", "https://www.tiktok.com/", "javascript:alert(1)", "ftp://instagram.com/x", "https://instagram.com.malo.com/x", "https://notinstagram.com/x", "https://www.google.com", "", "   ", "x".repeat(600), "https://www.instagram.com/a"])
      assert.equal(analizarPerfil(malo), null, malo);
  });

  await prueba("YouTube: manda clave y handle, devuelve suscriptores, vídeos y vistas como números", async () => {
    visitas.length = 0;
    const r = await consultarPerfil(analizarPerfil("https://www.youtube.com/@Google")!, claves);
    assert.equal(r.fuente, "YouTube Data API");
    assert.deepEqual([r.metricas?.nombre, r.metricas?.seguidores, r.metricas?.publicaciones, r.metricas?.vistas, r.metricas?.pais], ["Google", 12345678, 5000, 999999999, "US"]);
    assert.match(visitas[0], /forHandle=%40Google/);
    assert.match(visitas[0], /key=YT-KEY/);
  });

  await prueba("YouTube: canal por id, canal inexistente y suscriptores ocultos (no se inventa un 0)", async () => {
    const id = await consultarPerfil(analizarPerfil("https://www.youtube.com/channel/UCK8sQmJBp8GCxrOtXWBpyEA")!, claves);
    assert.equal(id.metricas?.nombre, "Google");
    assert.match(visitas.at(-1)!, /[?&]id=UCK8/);
    const no = await consultarPerfil(analizarPerfil("https://www.youtube.com/@NoExiste")!, claves);
    assert.deepEqual([no.metricas, no.nota], [null, "canal no encontrado"]);
    const oc = await consultarPerfil(analizarPerfil("https://www.youtube.com/@Oculto")!, claves);
    assert.equal(oc.metricas?.seguidores, null);
    assert.match(oc.nota ?? "", /oculta/);
  });

  await prueba("Instagram: business_discovery con el usuario, devuelve seguidores y web", async () => {
    visitas.length = 0;
    const r = await consultarPerfil(analizarPerfil("https://www.instagram.com/hotel_mediodia")!, claves);
    assert.equal(r.fuente, "Instagram Graph API");
    assert.deepEqual([r.metricas?.seguidores, r.metricas?.siguiendo, r.metricas?.publicaciones, r.metricas?.web, r.metricas?.nombre], [4321, 100, 250, "https://www.mediodiahotel.com/", "Hotel Mediodía"]);
    assert.match(visitas[0], /access_token=IG-TOKEN/);
  });

  await prueba("Instagram: una cuenta personal o inexistente da una nota clara, no un error", async () => {
    const r = await consultarPerfil(analizarPerfil("https://www.instagram.com/cuenta_personal")!, claves);
    assert.equal(r.metricas, null);
    assert.match(r.nota ?? "", /profesional/);
  });

  await prueba("sin claves o sin API oficial: nunca se hace ninguna petición y se explica por qué", async () => {
    visitas.length = 0;
    for (const u of ["https://www.youtube.com/@Google", "https://www.instagram.com/hotel_mediodia"]) {
      const r = await consultarPerfil(analizarPerfil(u)!, {});
      assert.equal(r.metricas, null);
      assert.match(r.nota ?? "", /falta configurar/);
    }
    for (const [u, re] of [["https://www.facebook.com/HotelMediodia", /Facebook/], ["https://www.tiktok.com/@a.b", /TikTok/], ["https://x.com/abc", /X /], ["https://www.linkedin.com/company/abc", /LinkedIn/]] as const) {
      const r = await consultarPerfil(analizarPerfil(u)!, claves);
      assert.deepEqual([r.metricas, r.fuente], [null, "ninguna"]);
      assert.match(r.nota ?? "", re);
    }
    assert.equal(visitas.length, 0, "no se pide nada a ninguna red");
  });

  await prueba("fallos de API (clave rechazada, sin conexión, id mal formado) quedan como nota y no rompen", async () => {
    modo = "403";
    const r = await consultarPerfil(analizarPerfil("https://www.youtube.com/@Google")!, claves);
    assert.deepEqual([r.metricas, /rechazó/.test(r.nota ?? "")], [null, true]);
    modo = "ok";
    process.env.YOUTUBE_API_BASE_URL = "http://127.0.0.1:1";
    assert.match((await consultarPerfil(analizarPerfil("https://www.youtube.com/@Google")!, claves)).nota ?? "", /conectar/);
    process.env.YOUTUBE_API_BASE_URL = base;
    assert.match((await consultarPerfil(analizarPerfil("https://www.instagram.com/hotel_mediodia")!, { ...claves, instagramId: "../../x" })).nota ?? "", /INSTAGRAM_USER_ID/);
  });

  await prueba("producción: las URLs de API simuladas se ignoran (las claves nunca salen hacia otro sitio)", async () => {
    const antes = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    visitas.length = 0;
    await consultarPerfil(analizarPerfil("https://www.youtube.com/@Google")!, { youtube: "K" }).catch(() => {});
    (process.env as Record<string, string | undefined>).NODE_ENV = antes;
    assert.equal(visitas.length, 0);
  });

  await prueba("Actor: deduplica, marca los no reconocidos, mezcla métricas y respeta metricas=false", async () => {
    process.env.YOUTUBE_API_KEY = "YT-KEY"; process.env.INSTAGRAM_ACCESS_TOKEN = "IG-TOKEN"; process.env.INSTAGRAM_USER_ID = "17841400000001";
    const urls = ["https://www.instagram.com/hotel_mediodia/", "instagram.com/Hotel_Mediodia?hl=es", "https://www.youtube.com/@Google", "https://www.facebook.com/HotelMediodia", "https://www.instagram.com/p/abc/", "no es una url"];
    const { ctx, items } = contextoMemoria(perfilesRedes.esquema.parse({ urls }));
    await perfilesRedes.run(ctx);
    assert.equal(items.length, 5, "el duplicado de Instagram se cuenta una vez");
    const ig = items.find((i) => i.red === "instagram")!;
    assert.deepEqual([ig.estado, ig.seguidores, ig.url], ["ok", 4321, "https://www.instagram.com/hotel_mediodia"]);
    assert.equal(items.find((i) => i.red === "youtube")!.seguidores, 12345678);
    const fb = items.find((i) => i.red === "facebook")!;
    assert.deepEqual([fb.estado, fb.seguidores ?? null], ["ok", null]);
    assert.equal(items.filter((i) => i.estado === "no reconocido").length, 2);
    const sin = contextoMemoria(perfilesRedes.esquema.parse({ urls: [urls[0]], metricas: false }));
    visitas.length = 0;
    await perfilesRedes.run(sin.ctx);
    assert.deepEqual([sin.items.length, "seguidores" in sin.items[0], visitas.length], [1, false, 0]);
  });

  await prueba("Actor: la entrada se valida (lista vacía, demasiadas, entradas enormes)", () => {
    for (const mal of [{ urls: [] }, { urls: Array(501).fill("instagram.com/ab") }, { urls: ["x".repeat(501)] }, {}]) assert.equal(perfilesRedes.esquema.safeParse(mal).success, false);
  });

  api.close();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
