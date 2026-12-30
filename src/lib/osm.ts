// Recolector de empresas reales por sector y zona, desde OpenStreetMap (datos abiertos, licencia ODbL).
// Lo usan el dashboard y worker/recolectar.ts. Uso por terminal: npx tsx worker/recolectar.ts <sector> [zona] [--radio=1500] [--max=50] [--salida=fichero.json] [--org=<uuid>]
// Cada empresa trae de dónde sale el dato (id de OpenStreetMap y fecha). No se inventa nada:
// si OpenStreetMap no tiene un dato, queda vacío.
import dns from "node:dns/promises";
import { claveWeb } from "@/lib/competidores";

export const SECTORES: Record<string, { etiqueta: string; filtros: string[] }> = {
  cafeterias: { etiqueta: "Cafeterías", filtros: ['["amenity"="cafe"]'] },
  restaurantes: { etiqueta: "Restaurantes", filtros: ['["amenity"="restaurant"]'] },
  gimnasios: { etiqueta: "Gimnasios", filtros: ['["leisure"="fitness_centre"]'] },
  peluquerias: { etiqueta: "Peluquerías", filtros: ['["shop"="hairdresser"]'] },
  clinicas_dentales: { etiqueta: "Clínicas dentales", filtros: ['["amenity"="dentist"]', '["healthcare"="dentist"]'] },
  inmobiliarias: { etiqueta: "Inmobiliarias", filtros: ['["office"="estate_agent"]', '["shop"="estate_agent"]'] },
  tiendas_ropa: { etiqueta: "Tiendas de ropa", filtros: ['["shop"="clothes"]'] },
  librerias: { etiqueta: "Librerías", filtros: ['["shop"="books"]'] },
  hoteles: { etiqueta: "Hoteles", filtros: ['["tourism"="hotel"]'] },
  agencias_marketing: { etiqueta: "Agencias de marketing y publicidad", filtros: ['["office"="advertising_agency"]', '["office"="marketing"]'] },
};

// Centros de zonas de Madrid (coordenadas aproximadas del centro del barrio); el radio se elige con --radio
export const ZONAS: Record<string, { etiqueta: string; lat: number; lon: number }> = {
  sol: { etiqueta: "Sol / Centro", lat: 40.4168, lon: -3.7038 },
  malasana: { etiqueta: "Malasaña", lat: 40.4256, lon: -3.7036 },
  chueca: { etiqueta: "Chueca", lat: 40.4227, lon: -3.6967 },
  lavapies: { etiqueta: "Lavapiés", lat: 40.4085, lon: -3.7005 },
  salamanca: { etiqueta: "Salamanca", lat: 40.43, lon: -3.68 },
  chamberi: { etiqueta: "Chamberí", lat: 40.435, lon: -3.704 },
  retiro: { etiqueta: "Retiro", lat: 40.4153, lon: -3.6845 },
  chamartin: { etiqueta: "Chamartín", lat: 40.46, lon: -3.677 },
  arganzuela: { etiqueta: "Arganzuela", lat: 40.398, lon: -3.699 },
};

export type Empresa = {
  nombre: string;
  sector: string;
  web: string | null;
  soloRedes: boolean;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  redes: Record<string, string>;
  origen: { fuente: string; id: string; consultado: string };
};

const REDES_OSM: Record<string, string[]> = {
  instagram: ["contact:instagram", "instagram"],
  facebook: ["contact:facebook", "facebook"],
  tiktok: ["contact:tiktok"],
  x: ["contact:twitter", "twitter"],
  youtube: ["contact:youtube"],
  linkedin: ["contact:linkedin"],
};
const DOMINIO_RED: Record<string, string> = { instagram: "https://www.instagram.com/", facebook: "https://www.facebook.com/", tiktok: "https://www.tiktok.com/@", x: "https://x.com/", youtube: "https://www.youtube.com/", linkedin: "https://www.linkedin.com/company/" };
const HOSTS_SOCIALES = /(^|\.)(instagram|facebook|tiktok|linktr\.ee|x|twitter)\.com$|(^|\.)linktr\.ee$/;

const SERVIDORES = ["https://overpass-api.de", "https://lz4.overpass-api.de", "https://z.overpass-api.de"];

export async function overpass(consulta: string, timeoutMs = 70_000): Promise<{ elements: { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] }> {
  let ultimo = "";
  // Su servidor gratuito se satura a menudo: hasta 3 rondas por todos los servidores, esperando entre rondas
  for (const s of [...SERVIDORES, ...SERVIDORES, ...SERVIDORES]) {
    if (ultimo && s === SERVIDORES[0]) await new Promise((r) => setTimeout(r, 15_000));
    try {
      const r = await fetch(`${s}/api/interpreter`, {
        method: "POST",
        headers: { "User-Agent": "CaptiaBot/0.1 (recolector de empresas)", "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(consulta),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const texto = await r.text();
      if (r.ok && texto.trimStart().startsWith("{")) return JSON.parse(texto);
      ultimo = `${s}: HTTP ${r.status}`;
    } catch (e) {
      ultimo = `${s}: ${(e as Error).message}`;
    }
  }
  throw new Error(`OpenStreetMap no respondió (${ultimo}). Prueba en unos minutos.`);
}

function normalizarWeb(w: string | undefined): string | null {
  if (!w) return null;
  let t = w.trim().split(";")[0].trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    return u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Comprobación rápida: el dominio existe. (La completa, con descarga, está en worker/recolectar.ts) */
export async function soloDns(web: string): Promise<string | null> {
  try {
    await dns.lookup(new URL(web).hostname);
    return web;
  } catch {
    return null;
  }
}

export async function recolectar(sector: string, zona: string, radio = 1500, max = 50, verificar: (web: string) => Promise<string | null> = soloDns): Promise<Empresa[]> {
  const s = SECTORES[sector];
  const z = ZONAS[zona];
  if (!s) throw new Error(`Sector desconocido. Opciones: ${Object.keys(SECTORES).join(", ")}`);
  if (!z) throw new Error(`Zona desconocida. Opciones: ${Object.keys(ZONAS).join(", ")}`);
  const consulta = `[out:json][timeout:60];(${s.filtros.map((f) => `nwr${f}(around:${radio},${z.lat},${z.lon});`).join("")});out tags 1500;`;
  const { elements } = await overpass(consulta);
  const hoy = new Date().toISOString().slice(0, 10);

  const porWeb = new Map<string, Empresa>();
  const sinWeb: Empresa[] = [];
  for (const el of elements) {
    const t = el.tags ?? {};
    if (!t.name) continue;
    const web = normalizarWeb(t.website ?? t["contact:website"]);
    const redes: Record<string, string> = {};
    for (const [red, claves] of Object.entries(REDES_OSM)) {
      const v = claves.map((k) => t[k]).find(Boolean);
      if (v) redes[red] = /^https?:/i.test(v) ? v : DOMINIO_RED[red] + v.replace(/^@/, "");
    }
    const calle = [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ");
    const direccion = [calle, t["addr:postcode"], t["addr:city"]].filter(Boolean).join(", ") || null;
    const emp: Empresa = {
      nombre: t.name,
      sector: s.etiqueta,
      web,
      soloRedes: !!web && HOSTS_SOCIALES.test(new URL(web).hostname),
      telefono: t.phone ?? t["contact:phone"] ?? null,
      email: t.email ?? t["contact:email"] ?? null,
      direccion,
      redes,
      origen: { fuente: "OpenStreetMap (ODbL)", id: `${el.type}/${el.id}`, consultado: hoy },
    };
    if (!web) sinWeb.push(emp);
    else {
      // Varias sucursales de la misma cadena comparten web: se queda una
      const k = claveWeb(web);
      if (!porWeb.has(k)) porWeb.set(k, emp);
    }
  }
  // Quita webs muertas (6 a la vez; cada host tiene su propia pausa)
  const candidatas = [...porWeb.values()].slice(0, max);
  const vivas: Empresa[] = [];
  let descartadas = 0;
  for (let i = 0; i < candidatas.length; i += 6) {
    const lote = candidatas.slice(i, i + 6);
    const res = await Promise.all(lote.map((e) => verificar(e.web!)));
    lote.forEach((e, j) => {
      if (res[j]) vivas.push({ ...e, web: res[j] });
      else descartadas++;
    });
  }
  if (descartadas) console.log(`  (descartadas ${descartadas} webs que ya no existen)`);
  return [...vivas, ...sinWeb].slice(0, max);
}


// Respuestas guardadas una hora: OpenStreetMap es un servicio gratuito y no hay que abusar de él
const cache = new Map<string, { t: number; datos: Empresa[] }>();
const HORA = 3600_000;

export function enCache(sector: string, zona: string): boolean {
  const g = cache.get(`${sector}:${zona}`);
  return !!g && Date.now() - g.t < HORA;
}

export async function recolectarConCache(sector: string, zona: string, max = 60): Promise<Empresa[]> {
  const k = `${sector}:${zona}`;
  const g = cache.get(k);
  if (g && Date.now() - g.t < HORA) return g.datos;
  const datos = await recolectar(sector, zona, 1500, max);
  cache.set(k, { t: Date.now(), datos });
  return datos;
}

// ---------- Búsqueda por nombre ("zara", "hola coffee") ----------
const cacheNombre = new Map<string, { hasta: number; datos: Empresa[] }>();

/**
 * Busca empresas por nombre en OpenStreetMap (Nominatim, gratuito: máx. 1 consulta/segundo, sin uso masivo).
 * Devuelve las que tienen web propia (una por web) y, aparte, las que no la tienen.
 * Si OpenStreetMap no tiene la empresa, se ofrece como «dirección probable» nombre.com / nombre.es solo si el dominio existe.
 */
export async function buscarPorNombre(nombre: string): Promise<Empresa[]> {
  const q = nombre.trim().replace(/\s+/g, " ").slice(0, 80);
  if (q.length < 2) return [];
  const clave = q.toLowerCase();
  const previo = cacheNombre.get(clave);
  if (previo && previo.hasta > Date.now()) return previo.datos;

  const hoy = new Date().toISOString().slice(0, 10);
  const url = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "jsonv2", extratags: "1", addressdetails: "1", countrycodes: "es,cl", limit: "20" })}`;
  let filas: { osm_type: string; osm_id: number; name?: string; display_name: string; extratags?: Record<string, string> }[] = [];
  try {
    const r = await fetch(url, { headers: { "User-Agent": "CaptiaBot/0.1 (busqueda de empresas por nombre)" }, signal: AbortSignal.timeout(15000) });
    if (r.ok) filas = await r.json();
  } catch {
    /* sin respuesta: se sigue con la dirección probable */
  }

  const porWeb = new Map<string, Empresa>();
  const sinWeb: Empresa[] = [];
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  for (const f of filas) {
    const t = f.extratags ?? {};
    const nombreEmp = f.name ?? "";
    // Solo coincidencias de verdad: el nombre contiene lo buscado (OSM devuelve calles y barrios parecidos)
    if (!nombreEmp || !norm(nombreEmp).includes(norm(q))) continue;
    const web = normalizarWeb(t.website ?? t["contact:website"]);
    const redes: Record<string, string> = {};
    for (const [red, claves] of Object.entries(REDES_OSM)) {
      const v = claves.map((k) => t[k]).find(Boolean);
      if (v) redes[red] = /^https?:/i.test(v) ? v : DOMINIO_RED[red] + v.replace(/^@/, "");
    }
    const emp: Empresa = {
      nombre: nombreEmp,
      sector: "",
      web,
      soloRedes: !!web && HOSTS_SOCIALES.test(new URL(web).hostname),
      telefono: t.phone ?? t["contact:phone"] ?? null,
      email: t.email ?? t["contact:email"] ?? null,
      direccion: f.display_name.split(",").slice(1, 4).join(",").trim() || null,
      redes,
      origen: { fuente: "OpenStreetMap (ODbL)", id: `${f.osm_type}/${f.osm_id}`, consultado: hoy },
    };
    if (!web) sinWeb.push(emp);
    else if (!porWeb.has(claveWeb(web))) porWeb.set(claveWeb(web), emp);
  }
  const resultado = [...porWeb.values(), ...sinWeb];

  // Dirección probable: solo si el dominio existe de verdad y no salió ya arriba
  const slug = norm(q).replace(/[^a-z0-9]/g, "");
  if (slug.length >= 2) {
    for (const tld of ["com", "es"]) {
      const w = await soloDns(`https://${slug}.${tld}`);
      if (w && !porWeb.has(claveWeb(w))) {
        resultado.push({ nombre: q.replace(/\b\w/g, (c) => c.toUpperCase()), sector: "", web: w, soloRedes: false, telefono: null, email: null, direccion: null, redes: {}, origen: { fuente: "Dirección probable (no confirmada)", id: `dns/${slug}.${tld}`, consultado: hoy } });
        break;
      }
    }
  }
  cacheNombre.set(clave, { hasta: Date.now() + 60 * 60 * 1000, datos: resultado });
  return resultado;
}
