// HTML → Markdown limpio (como Firecrawl): quita menús, scripts y avisos de cookies; resuelve enlaces relativos.
import * as cheerio from "cheerio";
import TurndownService from "turndown";

const BASURA = "script,style,noscript,svg,iframe,template,canvas,form[role=search]";
const RUIDO = "nav,footer,header,aside,[role=navigation],[role=banner],[role=contentinfo],[aria-label*=cookie i],[class*=cookie i],[id*=cookie i],[class*=consent i],[id*=consent i]";

const td = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
td.remove(["script", "style"]);

export type Metadatos = {
  titulo: string | null;
  descripcion: string | null;
  idioma: string | null;
  canonica: string | null;
  imagen: string | null;
  url: string;
  codigo: number;
};

function absoluta(href: string | undefined, base: string): string | null {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

export function metadatos(html: string, url: string, codigo = 200): Metadatos {
  const $ = cheerio.load(html);
  const meta = (n: string) => $(`meta[name="${n}"],meta[property="${n}"]`).attr("content")?.trim() || null;
  return {
    titulo: meta("og:title") ?? ($("title").first().text().trim() || null),
    descripcion: meta("description") ?? meta("og:description"),
    idioma: $("html").attr("lang")?.trim() || null,
    canonica: absoluta($('link[rel="canonical"]').attr("href"), url),
    imagen: absoluta(meta("og:image") ?? undefined, url),
    url,
    codigo,
  };
}

/** Enlaces de la página, absolutos y sin repetir, sin el ancla (#). */
export function enlaces(html: string, url: string): string[] {
  const $ = cheerio.load(html);
  const vistos = new Set<string>();
  $("a[href]").each((_, a) => {
    const abs = absoluta($(a).attr("href"), url);
    if (!abs) return;
    const u = new URL(abs);
    u.hash = "";
    vistos.add(u.toString());
  });
  return [...vistos];
}

/** Markdown de la página. soloPrincipal: descarta menús, cabeceras, pies y avisos, y se queda con <main>/<article> si existen. */
export function aMarkdown(html: string, url: string, soloPrincipal = true): string {
  const $ = cheerio.load(html);
  $(BASURA).remove();
  if (soloPrincipal) {
    const principal = $("main, article, [role=main]").first();
    if (principal.text().trim().length > 200) {
      $("body").empty().append(principal);
    }
    $(RUIDO).remove();
  }
  $("a[href]").each((_, a) => {
    const abs = absoluta($(a).attr("href"), url);
    if (abs) $(a).attr("href", abs);
    else $(a).removeAttr("href");
  });
  $("img[src]").each((_, i) => {
    const abs = absoluta($(i).attr("src"), url);
    if (abs) $(i).attr("src", abs);
    else $(i).remove();
  });
  const md = td.turndown($("body").html() ?? "");
  return md.replace(/\n{3,}/g, "\n\n").trim();
}
