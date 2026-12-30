import * as cheerio from "cheerio";
import { z } from "zod";
import { fetchPagina, sitemapsDeclarados } from "../fetcher";
import { enlaces } from "./markdown";
import { leerPagina } from "../leer";
import type { Actor, Contexto } from "./tipos";

export const esquemaMap = z.object({
  url: z.string().min(3).max(2000),
  limite: z.number().int().min(1).max(5000).default(500),
});
type Entrada = z.infer<typeof esquemaMap>;

async function urlsDeSitemap(sitemap: string, limite: number, profundidad = 0): Promise<string[]> {
  const r = await fetchPagina(sitemap);
  if (r.estado !== "ok") return [];
  const $ = cheerio.load(r.html, { xmlMode: true });
  const hijos = $("sitemap > loc").map((_, e) => $(e).text().trim()).get();
  const paginas = $("url > loc").map((_, e) => $(e).text().trim()).get();
  if (hijos.length && profundidad < 2) {
    const todas: string[] = [...paginas];
    for (const h of hijos.slice(0, 8)) {
      if (todas.length >= limite) break;
      todas.push(...(await urlsDeSitemap(h, limite - todas.length, profundidad + 1)));
    }
    return todas;
  }
  return paginas;
}

/** Todas las URLs que se pueden descubrir de un sitio: sitemaps declarados + /sitemap.xml + enlaces de la portada. */
export async function mapearSitio(url: string, limite: number): Promise<string[]> {
  const origen = new URL(url).origin;
  const sitemaps = new Set([...(await sitemapsDeclarados(origen)), `${origen}/sitemap.xml`]);
  const vistas = new Set<string>();
  for (const s of sitemaps) {
    for (const u of await urlsDeSitemap(s, limite)) {
      vistas.add(u);
      if (vistas.size >= limite) return [...vistas];
    }
  }
  const portada = await leerPagina(url);
  if (portada.estado === "ok") {
    const host = new URL(url).hostname.replace(/^www\./, "");
    for (const l of enlaces(portada.html, portada.urlFinal)) {
      if (new URL(l).hostname.replace(/^www\./, "") === host && vistas.size < limite) vistas.add(l);
    }
  }
  return [...vistas];
}

export const webMap: Actor<Entrada> = {
  slug: "web-map",
  nombre: "Web Map",
  descripcion: "Lista las URLs de un sitio leyendo sus sitemaps y los enlaces de la portada. Muy rápido: no descarga cada página.",
  categoria: "web",
  esquema: esquemaMap,
  campos: [
    { nombre: "url", etiqueta: "URL del sitio", tipo: "texto", obligatorio: true },
    { nombre: "limite", etiqueta: "Máximo de URLs", tipo: "numero", defecto: 500 },
  ],
  ejemplo: { url: "https://example.com", limite: 100 },
  async run(ctx: Contexto<Entrada>) {
    const urls = await mapearSitio(ctx.input.url, ctx.input.limite);
    await ctx.log(`${urls.length} URLs encontradas`);
    for (const u of urls) await ctx.push({ url: u });
  },
};
