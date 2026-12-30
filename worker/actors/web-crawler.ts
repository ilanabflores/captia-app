import { z } from "zod";
import { enlaces } from "./markdown";
import { esquemaScrape, leerComoFirecrawl } from "./web-scraper";
import type { Actor, Contexto } from "./tipos";

export const LIMITE_MAXIMO = 500;

export const esquemaCrawl = esquemaScrape.extend({
  limite: z.number().int().min(1).max(LIMITE_MAXIMO).default(20),
  profundidad: z.number().int().min(0).max(6).default(2),
  incluir: z.array(z.string().max(200)).max(20).default([]), // la ruta debe contener alguno
  excluir: z.array(z.string().max(200)).max(20).default([]),
  incluirSubdominios: z.boolean().default(false),
});
export type EntradaCrawl = z.infer<typeof esquemaCrawl>;

const NO_HTML = /\.(jpe?g|png|gif|webp|svg|ico|pdf|zip|rar|mp4|mp3|avi|mov|css|js|json|xml|woff2?|ttf|docx?|xlsx?|pptx?)$/i;

const mismoSitio = (a: URL, b: URL, subdominios: boolean) => {
  const h = (u: URL) => u.hostname.replace(/^www\./, "");
  return subdominios ? h(b) === h(a) || h(b).endsWith("." + h(a)) : h(a) === h(b);
};

/** Decide si un enlace descubierto entra en la cola. */
export function admitir(enlace: string, inicio: URL, f: Pick<EntradaCrawl, "incluir" | "excluir" | "incluirSubdominios">): boolean {
  let u: URL;
  try {
    u = new URL(enlace);
  } catch {
    return false;
  }
  if (!mismoSitio(inicio, u, f.incluirSubdominios) || NO_HTML.test(u.pathname)) return false;
  const ruta = u.pathname + u.search;
  if (f.excluir.some((x) => ruta.includes(x))) return false;
  return !f.incluir.length || f.incluir.some((x) => ruta.includes(x));
}

export const webCrawler: Actor<EntradaCrawl> = {
  slug: "web-crawler",
  nombre: "Web Crawler",
  descripcion: "Recorre un sitio siguiendo sus enlaces y devuelve cada página en Markdown. Con límite de páginas, profundidad y filtros de ruta.",
  categoria: "web",
  esquema: esquemaCrawl,
  campos: [
    { nombre: "url", etiqueta: "URL de inicio", tipo: "texto", obligatorio: true },
    { nombre: "limite", etiqueta: "Máximo de páginas", tipo: "numero", defecto: 20, ayuda: `Hasta ${LIMITE_MAXIMO}` },
    { nombre: "profundidad", etiqueta: "Profundidad", tipo: "numero", defecto: 2, ayuda: "0 = solo la página inicial" },
    { nombre: "incluir", etiqueta: "Solo rutas que contengan", tipo: "lista", ayuda: "Una por línea, p. ej. /blog/" },
    { nombre: "excluir", etiqueta: "Excluir rutas que contengan", tipo: "lista" },
    { nombre: "formatos", etiqueta: "Formatos", tipo: "lista", defecto: "markdown" },
    { nombre: "soloPrincipal", etiqueta: "Solo contenido principal", tipo: "casilla", defecto: true },
    { nombre: "incluirSubdominios", etiqueta: "Incluir subdominios", tipo: "casilla", defecto: false },
  ],
  ejemplo: { url: "https://example.com", limite: 10, profundidad: 1 },
  async run(ctx: Contexto<EntradaCrawl>) {
    const f = ctx.input;
    const inicio = new URL(f.url);
    await ctx.encolar(inicio.toString(), 0);
    let hechas = 0;
    const formatos = f.formatos.includes("links") ? f.formatos : [...f.formatos, "links" as const];
    while (hechas < f.limite) {
      if (await ctx.abortado()) {
        await ctx.log("Run detenido por el usuario");
        return;
      }
      const t = await ctx.siguiente();
      if (!t) break;
      const r = await leerComoFirecrawl(t.url, { formatos, soloPrincipal: f.soloPrincipal });
      if (!r.ok) {
        await ctx.log(`✗ ${t.url} · ${r.error}`);
        await ctx.terminada(t.url, false);
        if (hechas === 0 && t.profundidad === 0) throw new Error(r.error); // la página inicial es obligatoria
        continue;
      }
      hechas++;
      const links = (r.item.links as string[]) ?? [];
      if (!f.formatos.includes("links")) delete r.item.links;
      await ctx.push({ ...r.item, profundidad: t.profundidad });
      await ctx.terminada(t.url, true);
      await ctx.log(`✓ ${hechas}/${f.limite} · ${t.url}`);
      if (t.profundidad < f.profundidad) {
        for (const l of links) if (admitir(l, inicio, f)) await ctx.encolar(l, t.profundidad + 1);
      }
    }
  },
};
