// Encuentra páginas de producto de una tienda leyendo su sitemap.xml.
// Usa fetchPagina, así que respeta robots.txt, la pausa por dominio y la validación anti-SSRF.
import * as cheerio from "cheerio";
import { fetchPagina, sitemapsDeclarados } from "./fetcher";

const sinWww = (h: string) => h.replace(/^www\./, "");

function leerSitemap(xml: string) {
  const $ = cheerio.load(xml, { xml: true });
  const locs = (sel: string) => $(sel).map((_, el) => $(el).text().trim()).get();
  return { hijos: locs("sitemapindex > sitemap > loc"), paginas: locs("urlset > url > loc") };
}

function mismaWeb(candidata: string, origen: URL): URL | null {
  try {
    const u = new URL(candidata);
    return /^https?:$/.test(u.protocol) && sinWww(u.host) === sinWww(origen.host) ? u : null;
  } catch {
    return null;
  }
}

const RUTA_PRODUCTO = /\/(products?|productos?)\/[^/]+/i;

/** Enlaces de la portada que parecen fichas de producto. Sirve cuando la web no tiene sitemap útil. */
function productosDeLaPortada(html: string, origen: URL, max: number): string[] {
  const $ = cheerio.load(html);
  const urls = new Set<string>();
  $("a[href]").each((_, el) => {
    if (urls.size >= max) return;
    let u: URL | null = null;
    try {
      u = mismaWeb(new URL($(el).attr("href") ?? "", origen).toString(), origen);
    } catch {
      return; // enlace mal formado en la web
    }
    if (u && RUTA_PRODUCTO.test(u.pathname)) urls.add(`${u.origin}${u.pathname}`);
  });
  return [...urls];
}

/** Hasta `max` URLs de producto de la web: sitemap (declarado en robots.txt o en rutas habituales) y, si no, la portada. */
export async function descubrirProductos(web: string, max: number, htmlPortada?: string): Promise<string[]> {
  const origen = new URL(web);
  const candidatos = new Set<string>();
  for (const s of await sitemapsDeclarados(origen.origin)) {
    try {
      const u = mismaWeb(new URL(s, origen).toString(), origen);
      if (u) candidatos.add(u.toString());
    } catch {
      /* línea «Sitemap:» mal escrita en robots.txt */
    }
  }
  for (const ruta of ["/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"]) candidatos.add(origen.origin + ruta);

  for (const sitemap of [...candidatos].slice(0, 4)) {
    const r = await fetchPagina(sitemap);
    if (r.estado === "bloqueado" || r.estado === "robots") break; // no se insiste
    if (r.estado !== "ok") continue;

    const raiz = leerSitemap(r.html);
    const urls = new Set<string>();
    const anadir = (paginas: string[], esDeProductos: boolean) => {
      for (const p of paginas) {
        if (urls.size >= max) return;
        const u = mismaWeb(p, origen);
        if (!u || u.pathname === "/") continue;
        if (esDeProductos ? !/^\/(shop|tienda|products?|productos?)\/?$/i.test(u.pathname) : RUTA_PRODUCTO.test(u.pathname)) {
          urls.add(u.toString());
        }
      }
    };

    anadir(raiz.paginas, false);
    const deProductos = raiz.hijos.filter((h) => mismaWeb(h, origen) && /produ/i.test(new URL(h).pathname) && !/(cat|tag|brand|marca)/i.test(new URL(h).pathname));
    for (const hijo of deProductos.slice(0, 2)) {
      if (urls.size >= max) break;
      const s = await fetchPagina(hijo);
      if (s.estado === "bloqueado" || s.estado === "robots") break;
      if (s.estado === "ok") anadir(leerSitemap(s.html).paginas, true);
    }
    if (urls.size) return [...urls];
  }
  return htmlPortada ? productosDeLaPortada(htmlPortada, origen, max) : [];
}
