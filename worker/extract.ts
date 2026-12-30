import * as cheerio from "cheerio";
import { cfg } from "./config";
import { selectoresPara } from "./selectores";

export type Producto = {
  nombre?: string;
  precio?: number;
  moneda?: string;
  valoracion?: number;
  resenas?: number;
  metodo: "json-ld" | "meta" | "selectores" | "ia" | "ninguno";
};

/** Convierte "89,90 €", "1.299,00", "€89.90" en número. */
export function parsePrecio(texto: string | undefined | null): number | undefined {
  if (!texto) return undefined;
  let s = String(texto).replace(/[^\d.,]/g, "");
  if (!s) return undefined;
  const coma = s.lastIndexOf(","), punto = s.lastIndexOf(".");
  if (coma >= 0 && punto >= 0) {
    // el último separador es el decimal
    s = coma > punto ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (coma >= 0) {
    s = /,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (punto >= 0) {
    s = /\.\d{1,2}$/.test(s) ? s : s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function num(x: unknown): number | undefined {
  if (x == null || x === "") return undefined;
  const n = typeof x === "number" ? x : parsePrecio(String(x));
  return n;
}

function aplanar(nodo: unknown, salida: Record<string, unknown>[] = []) {
  if (Array.isArray(nodo)) nodo.forEach((n) => aplanar(n, salida));
  else if (nodo && typeof nodo === "object") {
    const o = nodo as Record<string, unknown>;
    salida.push(o);
    if (o["@graph"]) aplanar(o["@graph"], salida);
  }
  return salida;
}

function esProducto(o: Record<string, unknown>) {
  const t = o["@type"];
  return Array.isArray(t) ? t.includes("Product") : t === "Product";
}

function desdeJsonLd($: cheerio.CheerioAPI): Producto | null {
  const objetos: Record<string, unknown>[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      aplanar(JSON.parse($(el).contents().text()), objetos);
    } catch {
      /* JSON-LD mal formado: se ignora */
    }
  });
  const p = objetos.find(esProducto);
  if (!p) return null;
  const ofertas = aplanar(p["offers"]);
  const oferta = ofertas.find((o) => o["price"] != null || o["lowPrice"] != null) ?? ofertas[0];
  const rating = (p["aggregateRating"] ?? {}) as Record<string, unknown>;
  const prod: Producto = {
    nombre: typeof p["name"] === "string" ? p["name"] : undefined,
    precio: num(oferta?.["price"] ?? oferta?.["lowPrice"]),
    moneda: typeof oferta?.["priceCurrency"] === "string" ? (oferta["priceCurrency"] as string) : undefined,
    valoracion: num(rating["ratingValue"]),
    resenas: num(rating["reviewCount"] ?? rating["ratingCount"]),
    metodo: "json-ld",
  };
  return prod.precio != null || prod.nombre ? prod : null;
}

function desdeMeta($: cheerio.CheerioAPI): Producto | null {
  const m = (n: string) =>
    $(`meta[property="${n}"], meta[name="${n}"], meta[itemprop="${n}"]`).first().attr("content");
  const precio = num(m("product:price:amount") ?? m("og:price:amount") ?? m("price"));
  const nombre = m("og:title") ?? ($("title").first().text().trim() || undefined);
  if (precio == null) return null;
  return { nombre, precio, moneda: m("product:price:currency") ?? m("og:price:currency"), metodo: "meta" };
}

function desdeSelectores($: cheerio.CheerioAPI, url: string): Producto | null {
  const s = selectoresPara(new URL(url).hostname);
  if (!s) return null;
  const txt = (sel?: string) => (sel ? $(sel).first().text().trim() : "");
  const precio = parsePrecio(txt(s.precio));
  if (precio == null) return null;
  return {
    nombre: txt(s.nombre) || undefined,
    precio,
    valoracion: parsePrecio(txt(s.valoracion)),
    resenas: parsePrecio(txt(s.resenas)),
    metodo: "selectores",
  };
}

const DOMINIOS_REDES: Record<string, string[]> = {
  instagram: ["instagram.com"],
  facebook: ["facebook.com"],
  linkedin: ["linkedin.com"],
  tiktok: ["tiktok.com"],
  x: ["x.com", "twitter.com"],
  youtube: ["youtube.com"],
};

/** Enlaces a la ficha del negocio en Google Maps, que es donde están sus reseñas. */
function esFichaGoogle(u: URL): boolean {
  const h = u.hostname.toLowerCase().replace(/^www\./, "");
  if (h === "maps.app.goo.gl" || h === "g.page") return true;
  if (/^\/(maps\/contrib|maps\/@)/.test(u.pathname)) return false; // reseñas de un usuario o vista de calle: no es la ficha
  if (h === "goo.gl") return u.pathname.startsWith("/maps/");
  if (h === "maps.google.com" || h === "maps.google.es" || h === "maps.google.cl") return true;
  return /^google\.(com|es|cl)$/.test(h) && u.pathname.startsWith("/maps");
}

/** Perfiles de redes sociales enlazados desde la página (el primero de cada red). */
export function detectarRedes(html: string): Record<string, string> {
  const $ = cheerio.load(html);
  const encontradas: Record<string, string> = {};
  // Perfiles que la web declara para Google en sus datos estructurados (sameAs): son lo más fiable, por eso van primero
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      for (const o of aplanar(JSON.parse($(el).contents().text()))) {
        const lista = Array.isArray(o["sameAs"]) ? o["sameAs"] : typeof o["sameAs"] === "string" ? [o["sameAs"]] : [];
        for (const enlace of lista) {
          if (typeof enlace !== "string") continue;
          let u: URL;
          try {
            u = new URL(enlace);
          } catch {
            continue;
          }
          if (u.pathname === "/" || !/^https?:$/.test(u.protocol)) continue;
          const host = u.hostname.toLowerCase();
          for (const [red, dominios] of Object.entries(DOMINIOS_REDES)) {
            if (!encontradas[red] && dominios.some((d) => host === d || host.endsWith("." + d))) encontradas[red] = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
          }
        }
      }
    } catch {
      /* JSON-LD mal formado */
    }
  });
  $("a[href]").each((_, el) => {
    let u: URL;
    try {
      u = new URL($(el).attr("href")!);
    } catch {
      return; // enlace relativo o mal formado
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return;
    // Se descartan portadas, botones de "compartir", publicaciones sueltas y vídeos: no son perfiles
    if (u.pathname === "/" || /^\/(sharer|share|intent|shareArticle|dialog|plugins|tr|p|reel|reels|tv|explore|stories|accounts|embed|watch|playlist|shorts)(\/|$)/i.test(u.pathname)) return;
    // Enlaces de publicidad, banners o créditos de quien hizo la web: no son las redes del negocio
    const enZonaAjena = $(el).closest('[class*="swiper" i], [class*="slick" i], [class*="banner" i], [class*="carousel" i], [class*="slider" i], [class*="advert" i], [class*="credit" i], [class*="powered" i], [class*="support" i]').length > 0;
    const credito = /(dise[ñn]o|desarroll|creado|hecho|realizado|powered)[^.]{0,20}\b(por|by)\b/i.test($(el).parent().text().slice(0, 200));
    if (enZonaAjena || credito) return;
    if (!encontradas.google && esFichaGoogle(u)) encontradas.google = u.toString();
    const host = u.hostname.toLowerCase();
    for (const [red, dominios] of Object.entries(DOMINIOS_REDES)) {
      if (!encontradas[red] && dominios.some((d) => host === d || host.endsWith("." + d))) {
        encontradas[red] = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
      }
    }
  });
  // Orden estable, para poder comparar entre lecturas
  return Object.fromEntries(Object.entries(encontradas).sort(([a], [b]) => a.localeCompare(b)));
}

/** Texto visible de la página, sin scripts ni estilos. */
export function textoLimpio(html: string, max = 20000): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, iframe, header nav, footer, aside, nav").remove();
  // Bloques que cambian solos en cada carga (relacionados, recomendados, carruseles, carrito, cookies...): no son cambios del negocio.
  // Si un bloque así contiene casi todo el texto (p. ej. un <div class="slider"> que envuelve la página), no se toca.
  const total = $("body").text().length;
  $('[class*="related" i], [class*="relacionad" i], [class*="recommend" i], [class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="cart" i], [class*="cookie" i], [class*="popup" i], [class*="recently" i], [class*="upsell" i], [id*="related" i], [id*="cookie" i]').each((_, el) => {
    if (/^(html|body|main)$/i.test(el.tagName ?? "")) return;
    if ($(el).text().length > total * 0.5) return;
    $(el).remove();
  });
  return $("body").text().replace(/\s+/g, " ").trim().slice(0, max);
}

async function desdeIA(html: string): Promise<Producto | null> {
  if (!cfg.geminiKey) return null;
  const texto = textoLimpio(html, 6000);
  const prompt =
    'Del siguiente texto de una página de producto extrae JSON con las claves: nombre (string), precio (número, sin símbolo), moneda (código ISO), valoracion (número o null), resenas (número o null). Si no hay un producto claro responde {"precio":null}. Responde SOLO con el JSON.\n\n' +
    texto;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${cfg.geminiModelo}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.geminiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0 },
        }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const j = JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}");
    const precio = num(j.precio);
    if (precio == null) return null;
    return { nombre: j.nombre ?? undefined, precio, moneda: j.moneda ?? undefined, valoracion: num(j.valoracion), resenas: num(j.resenas), metodo: "ia" };
  } catch {
    return null;
  }
}

/** Orden de intentos: datos estructurados → meta → selectores de la tienda → IA. */
export async function extraerProducto(html: string, url: string): Promise<Producto> {
  const $ = cheerio.load(html);
  return (
    desdeJsonLd($) ??
    desdeMeta($) ??
    desdeSelectores($, url) ??
    (await desdeIA(html)) ?? { metodo: "ninguno" }
  );
}
