// Ficha de un negocio a partir de su portada: qué hace, servicios, contacto y dónde mira sus tarifas.
// Solo datos que la web publica de forma abierta; sin IA ni adivinar.
import * as cheerio from "cheerio";

export type Ficha = {
  descripcion: string | null;
  servicios: string[];
  telefonos: string[];
  emails: string[];
  direccion: string | null;
};

export type Hallazgo = { ficha: Ficha; paginaContacto: string | null; paginaTarifas: string | null };

const RE_TEL = /(?<![\d+])(?:\+(?:34|56)[\s.-]?)?[6-9](?:[\s.-]?\d){8}(?![\d])/g; // 9 dígitos, agrupados como sea
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const RE_EMAIL_VALIDO = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/; // sin la marca g: .test() no guarda estado
const EMAIL_BASURA = /\.(png|jpe?g|gif|webp|svg)$|@(example|ejemplo|sentry|wixpress|domain|dominio|email|correo|tudominio|tuempresa|miweb)\.|^(usuario|tu|tucorreo|email|nombre)@/i;

/** Mismo teléfono escrito con y sin prefijo (+34): se compara por sus últimos 9 dígitos y se conserva la primera forma. */
const sinRepetidos = (tels: string[]) => {
  const vistos = new Set<string>();
  return tels.filter((t) => {
    const k = t.replace(/\D/g, "").slice(-9);
    return !vistos.has(k) && !!vistos.add(k);
  }).slice(0, 3);
};
/** Teléfono completo: 9 dígitos nacionales (con o sin prefijo +34 / +56). Descarta números cortados o que son otra cosa. */
const telValido = (t: string) => {
  const d = t.replace(/\D/g, "");
  return t.startsWith("+") ? (/^34\d{9}$/.test(d) || /^56\d{9}$/.test(d)) : /^[6-9]\d{8}$/.test(d);
};
const unicos = (xs: string[], max: number) => [...new Set(xs)].slice(0, max);
const limpiar = (t: string) => t.replace(/\s+/g, " ").trim();
// Enlaces tel:/mailto: mal codificados (web con errores de verdad: % sueltos, etc.) no deben tirar toda la lectura abajo.
const decodificar = (t: string) => { try { return decodeURIComponent(t); } catch { return t; } };

function jsonLd($: cheerio.CheerioAPI): Record<string, unknown>[] {
  const salida: Record<string, unknown>[] = [];
  const aplanar = (n: unknown) => {
    if (Array.isArray(n)) n.forEach(aplanar);
    else if (n && typeof n === "object") {
      salida.push(n as Record<string, unknown>);
      aplanar((n as Record<string, unknown>)["@graph"]);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      aplanar(JSON.parse($(el).contents().text()));
    } catch {
      /* JSON-LD mal formado */
    }
  });
  return salida;
}

function direccionDe(objs: Record<string, unknown>[]): string | null {
  for (const o of objs) {
    const a = o["address"];
    if (typeof a === "string" && a.trim()) return limpiar(a);
    if (a && typeof a === "object") {
      const d = a as Record<string, unknown>;
      const partes = ["streetAddress", "postalCode", "addressLocality", "addressRegion"].map((k) => (typeof d[k] === "string" ? (d[k] as string).trim() : "")).filter(Boolean);
      if (partes.length >= 2) return partes.join(", ");
    }
  }
  return null;
}

export function extraerFicha(html: string, urlBase: string): Hallazgo {
  const $ = cheerio.load(html);
  const base = new URL(urlBase);
  const objs = jsonLd($);
  const mismaWeb = (href: string | undefined) => {
    try {
      const u = new URL(href ?? "", base);
      return /^https?:$/.test(u.protocol) && u.hostname.replace(/^www\./, "") === base.hostname.replace(/^www\./, "") ? u : null;
    } catch {
      return null;
    }
  };

  // Qué hace
  const meta = (n: string) => $(`meta[name="${n}"], meta[property="${n}"]`).first().attr("content");
  const desc = limpiar(meta("description") ?? meta("og:description") ?? "");
  const descripcion = desc.length >= 20 ? desc.slice(0, 400) : null;

  // Contacto: enlaces tel:/mailto:, datos estructurados y, para teléfonos, solo texto de cabecera, pie o zonas de contacto
  const telefonos: string[] = [];
  const emails: string[] = [];
  $('a[href^="tel:"]').each((_, el) => void telefonos.push(decodificar($(el).attr("href")!.slice(4)).replace(/[^\d+]/g, "")));
  $('a[href^="mailto:"]').each((_, el) => void emails.push(decodificar($(el).attr("href")!.slice(7)).split("?")[0].trim().toLowerCase()));
  for (const o of objs) {
    if (typeof o["telephone"] === "string") telefonos.push(o["telephone"].replace(/[^\d+]/g, ""));
    if (typeof o["email"] === "string") emails.push(o["email"].trim().toLowerCase());
  }
  const zonaContacto = limpiar($('footer, header, [class*="contact" i], [id*="contact" i]').text());
  for (const m of zonaContacto.match(RE_TEL) ?? []) telefonos.push(m.replace(/[^\d+]/g, ""));
  // Se separan los elementos con un espacio: si no, «info@web.com» y el texto que va pegado detrás se funden en un solo email
  const cuerpo = $("body").clone();
  cuerpo.find("script, style, noscript").remove();
  const textoConEspacios = limpiar(cuerpo.html()!.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " "));
  for (const m of textoConEspacios.match(RE_EMAIL) ?? []) emails.push(m.toLowerCase());

  // Servicios: enlaces cuyo destino habla de servicios, con su texto
  const servicios: string[] = [];
  $("a[href]").each((_, el) => {
    const u = mismaWeb($(el).attr("href"));
    const texto = limpiar($(el).text());
    if (!u || texto.length < 4 || texto.length > 60) return;
    if (/\/(servicios?|services?|soluciones|especialidades)\/[^/]+/i.test(u.pathname) && !/^(servicios?|services?|soluciones)$/i.test(texto)) servicios.push(texto);
  });

  // Páginas a seguir
  let paginaContacto: string | null = null;
  let paginaTarifas: string | null = null;
  $("a[href]").each((_, el) => {
    const u = mismaWeb($(el).attr("href"));
    if (!u) return;
    if (!paginaContacto && /\/(contacto|contactanos|contacta|contact|contact-us)\/?$/i.test(u.pathname)) paginaContacto = `${u.origin}${u.pathname}`;
    if (!paginaTarifas && /\/(tarifas?|precios?|pricing|planes|presupuesto)\/?$/i.test(u.pathname)) paginaTarifas = `${u.origin}${u.pathname}`;
  });

  return {
    ficha: {
      descripcion,
      servicios: unicos(servicios, 12),
      telefonos: sinRepetidos(telefonos.filter(telValido)),
      emails: unicos(emails.filter((e) => RE_EMAIL_VALIDO.test(e) && !EMAIL_BASURA.test(e)), 3),
      direccion: direccionDe(objs),
    },
    paginaContacto,
    paginaTarifas,
  };
}

/** Une dos fichas: lo que ya hay en la primera se completa con lo que traiga la segunda. */
export function unirFichas(a: Ficha, b: Ficha): Ficha {
  return {
    descripcion: a.descripcion ?? b.descripcion,
    servicios: unicos([...a.servicios, ...b.servicios], 12),
    telefonos: sinRepetidos([...a.telefonos, ...b.telefonos]),
    emails: unicos([...a.emails, ...b.emails], 3),
    direccion: a.direccion ?? b.direccion,
  };
}

export function fichaVacia(f: Ficha) {
  return !f.descripcion && !f.servicios.length && !f.telefonos.length && !f.emails.length && !f.direccion;
}
