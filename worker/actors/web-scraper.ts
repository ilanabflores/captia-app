import { z } from "zod";
import { detectarRedes } from "../extract";
import { extraerFicha } from "../ficha";
import { leerPagina } from "../leer";
import { aMarkdown, enlaces, metadatos } from "./markdown";
import type { Actor, Contexto } from "./tipos";

export const MAX_MARKDOWN = 200_000;
export const FORMATOS = ["markdown", "html", "links", "contacto"] as const;

export const esquemaScrape = z.object({
  url: z.string().min(3).max(2000),
  formatos: z.array(z.enum(FORMATOS)).min(1).default(["markdown"]),
  soloPrincipal: z.boolean().default(true),
});
export type EntradaScrape = z.infer<typeof esquemaScrape>;

/** Lee una URL y devuelve su contenido en los formatos pedidos. Reutilizado por el crawler. */
export async function leerComoFirecrawl(url: string, f: Pick<EntradaScrape, "formatos" | "soloPrincipal">) {
  const r = await leerPagina(url);
  if (r.estado !== "ok") return { ok: false as const, url, estado: r.estado, error: r.motivo };
  const item: Record<string, unknown> = {
    url: r.urlFinal,
    estado: "ok",
    metadata: metadatos(r.html, r.urlFinal, r.codigo),
  };
  if (f.formatos.includes("markdown")) {
    const md = aMarkdown(r.html, r.urlFinal, f.soloPrincipal);
    // Páginas gigantes (registros, listados enormes) llenarían la base: se recortan y se avisa
    item.markdown = md.length > MAX_MARKDOWN ? md.slice(0, MAX_MARKDOWN) : md;
    if (md.length > MAX_MARKDOWN) item.recortado = true;
  }
  if (f.formatos.includes("html")) item.html = r.html;
  if (f.formatos.includes("links")) item.links = enlaces(r.html, r.urlFinal);
  if (f.formatos.includes("contacto")) {
    const { ficha } = extraerFicha(r.html, r.urlFinal);
    item.contacto = { telefonos: ficha.telefonos, emails: ficha.emails, direccion: ficha.direccion, redes: detectarRedes(r.html) };
  }
  return { ok: true as const, url: r.urlFinal, item, html: r.html };
}

export const webScraper: Actor<EntradaScrape> = {
  slug: "web-scraper",
  nombre: "Web Scraper",
  descripcion: "Lee una página y la devuelve en Markdown, HTML, enlaces o datos de contacto. Respeta robots.txt y no esquiva bloqueos.",
  categoria: "web",
  esquema: esquemaScrape,
  campos: [
    { nombre: "url", etiqueta: "URL", tipo: "texto", obligatorio: true, ayuda: "https://ejemplo.com/pagina" },
    { nombre: "formatos", etiqueta: "Formatos", tipo: "lista", defecto: "markdown", ayuda: "Uno por línea: markdown, html, links, contacto" },
    { nombre: "soloPrincipal", etiqueta: "Solo contenido principal", tipo: "casilla", defecto: true, ayuda: "Quita menús, pies y avisos de cookies" },
  ],
  ejemplo: { url: "https://example.com", formatos: ["markdown", "links"] },
  async run(ctx: Contexto<EntradaScrape>) {
    const r = await leerComoFirecrawl(ctx.input.url, ctx.input);
    if (!r.ok) {
      await ctx.log(`No se pudo leer ${r.url}: ${r.error}`);
      await ctx.push({ url: r.url, estado: r.estado, error: r.error });
      throw new Error(r.error);
    }
    await ctx.push(r.item);
  },
};
