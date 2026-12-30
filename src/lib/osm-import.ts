// Importador de puntos de OpenStreetMap con datos de contacto en Madrid (ODbL: © colaboradores de OpenStreetMap).
import fs from "node:fs";
import { pool } from "@/lib/db";
import { normalizar } from "@/lib/censo";
import { overpass } from "@/lib/osm";

export const ATRIBUCION_OSM = "© colaboradores de OpenStreetMap (ODbL)";
type Elemento = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };

export type Poi = {
  osm_tipo: string; osm_id: number; nombre: string; nombre_n: string; categoria: string | null; lat: number; lon: number;
  web: string | null; telefono: string | null; email: string | null; redes: Record<string, string>; direccion: string | null; cod_postal: string | null;
};

const REDES: Record<string, { tags: string[]; base: string; host: RegExp }> = {
  instagram: { tags: ["contact:instagram", "instagram"], base: "https://www.instagram.com/", host: /(^|\.)instagram\.com$/ },
  facebook: { tags: ["contact:facebook", "facebook"], base: "https://www.facebook.com/", host: /(^|\.)facebook\.com$/ },
  tiktok: { tags: ["contact:tiktok"], base: "https://www.tiktok.com/@", host: /(^|\.)tiktok\.com$/ },
  x: { tags: ["contact:twitter", "twitter"], base: "https://x.com/", host: /(^|\.)(x|twitter)\.com$/ },
  youtube: { tags: ["contact:youtube"], base: "https://www.youtube.com/", host: /(^|\.)youtube\.com$/ },
  linkedin: { tags: ["contact:linkedin"], base: "https://www.linkedin.com/company/", host: /(^|\.)linkedin\.com$/ },
};
const HOST_SOCIAL = /(^|\.)(instagram|facebook|tiktok|twitter|x|youtube|linkedin|linktr\.ee|wa\.me)(\.com)?$/;
const CATEGORIAS = ["amenity", "shop", "tourism", "office", "leisure", "craft", "healthcare"];

/** «91 366 01 03», «0034 913660103», «+34 913 660 103; 600123123» → «+34913660103;+34600123123». Descarta lo que no parece un teléfono español. */
export function normalizarTelefonos(v?: string): string | null {
  if (!v) return null;
  const salida = new Set<string>();
  for (const parte of v.split(/[;,/]|\s+o\s+/)) {
    let d = parte.replace(/[^\d+]/g, "");
    if (d.startsWith("00")) d = "+" + d.slice(2);
    if (d.startsWith("+34")) d = d.slice(3);
    else if (d.startsWith("+")) continue; // extranjero: no se toca
    if (/^[6-9]\d{8}$/.test(d)) salida.add("+34" + d);
  }
  return salida.size ? [...salida].join(";") : null;
}

/** Perfil de red social a partir de una URL o de un «@usuario». */
function urlRed(red: string, valor: string): string | null {
  const v = valor.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v);
    if (REDES[red].host.test(u.hostname) && u.pathname.length > 1) return u.toString();
  } catch {
    /* no es una URL: se prueba como usuario */
  }
  const usuario = v.replace(/^@/, "");
  return /^[\w.\-]{2,60}$/.test(usuario) ? REDES[red].base + usuario : null;
}

/** Web propia (descarta las que en realidad son redes sociales, que pasan a `redes`) y perfiles sociales de las etiquetas. */
export function contactoDeEtiquetas(t: Record<string, string>): { web: string | null; redes: Record<string, string>; email: string | null; telefono: string | null } {
  const redes: Record<string, string> = {};
  for (const [red, def] of Object.entries(REDES)) {
    for (const tag of def.tags) {
      const u = t[tag] ? urlRed(red, t[tag]) : null;
      if (u) { redes[red] = u; break; }
    }
  }
  let web: string | null = null;
  for (const tag of ["website", "contact:website", "url"]) {
    const v = t[tag]?.trim();
    if (!v) continue;
    try {
      const u = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v);
      if (!u.hostname.includes(".")) continue;
      if (HOST_SOCIAL.test(u.hostname)) {
        const red = Object.entries(REDES).find(([, d]) => d.host.test(u.hostname))?.[0];
        if (red && !redes[red] && u.pathname.length > 1) redes[red] = u.toString();
        continue;
      }
      web = u.toString();
      break;
    } catch {
      /* web mal escrita en OSM */
    }
  }
  const email = [t["email"], t["contact:email"]].map((e) => e?.split(";")[0].trim().toLowerCase()).find((e) => e && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e)) ?? null;
  return { web, redes, email, telefono: normalizarTelefonos([t["phone"], t["contact:phone"], t["mobile"], t["contact:mobile"]].filter(Boolean).join(";")) };
}

export function aPoi(el: Elemento): Poi | null {
  const t = el.tags;
  const nombre = t?.name?.trim();
  const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
  if (!t || !nombre || lat == null || lon == null) return null;
  const categoria = CATEGORIAS.find((c) => t[c]);
  if (!categoria) return null; // paradas, senderos, etc.: no son negocios
  const c = contactoDeEtiquetas(t);
  if (!c.web && !c.telefono && !c.email && !Object.keys(c.redes).length) return null; // sin datos de contacto no aporta
  const dir = [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(", ");
  return { osm_tipo: el.type, osm_id: el.id, nombre, nombre_n: normalizar(nombre), categoria: `${categoria}=${t[categoria]}`, lat, lon, ...c, direccion: dir || null, cod_postal: /^\d{5}$/.test(t["addr:postcode"] ?? "") ? t["addr:postcode"] : null };
}

export function consultaMadrid(bbox?: [number, number, number, number]): string {
  const donde = bbox ? `(${bbox.join(",")})` : "(area.m)";
  const claves = ["website", "contact:website", "url", "phone", "contact:phone", "mobile", "email", "contact:email", "contact:instagram", "instagram", "contact:facebook", "facebook"];
  return `[out:json][timeout:300];${bbox ? "" : 'area["wikidata"="Q2807"]["boundary"="administrative"]->.m;'}(${claves.map((k) => `nwr${donde}["name"]["${k}"];`).join("")});out center tags;`;
}

async function guardar(pois: Poi[], carga: Date) {
  if (!pois.length) return;
  const col = <K extends keyof Poi>(k: K) => pois.map((p) => p[k]);
  await pool.query(
    `INSERT INTO saas_osm_poi (osm_tipo,osm_id,nombre,nombre_n,categoria,lat,lon,web,telefono,email,redes,direccion,cod_postal,carga)
     SELECT a,b,c,d,e,f,g,h,i,j,k::jsonb,l,m,$14::timestamptz FROM unnest($1::text[],$2::bigint[],$3::text[],$4::text[],$5::text[],$6::float8[],$7::float8[],$8::text[],$9::text[],$10::text[],$11::text[],$12::text[],$13::text[]) AS t(a,b,c,d,e,f,g,h,i,j,k,l,m)
     ON CONFLICT (osm_tipo,osm_id) DO UPDATE SET nombre=EXCLUDED.nombre, nombre_n=EXCLUDED.nombre_n, categoria=EXCLUDED.categoria, lat=EXCLUDED.lat, lon=EXCLUDED.lon, web=EXCLUDED.web,
       telefono=EXCLUDED.telefono, email=EXCLUDED.email, redes=EXCLUDED.redes, direccion=EXCLUDED.direccion, cod_postal=EXCLUDED.cod_postal, carga=EXCLUDED.carga`,
    [col("osm_tipo"), col("osm_id"), col("nombre"), col("nombre_n"), col("categoria"), col("lat"), col("lon"), col("web"), col("telefono"), col("email"), pois.map((p) => JSON.stringify(p.redes)), col("direccion"), col("cod_postal"), carga.toISOString()]
  );
}

export type ResultadoOsm = { elementos: number; guardados: number; retirados: number; estado: "completa" | "parcial"; cargaId: number };

/**
 * Importa los puntos con contacto de OSM en Madrid (toda la ciudad, o solo un `bbox` = [sur, oeste, norte, este], o un JSON de Overpass ya descargado).
 * Una carga de toda la ciudad retira los puntos que ya no existen en OSM, salvo que traiga menos de la mitad de lo que había; las de bbox nunca retiran.
 */
export async function importarOsm(o: { bbox?: [number, number, number, number]; fuente?: string; log?: (m: string) => void } = {}): Promise<ResultadoOsm> {
  const log = o.log ?? (() => {});
  const carga = new Date();
  const previos = Number((await pool.query("SELECT count(*) FROM saas_osm_poi")).rows[0].count);
  const etiqueta = o.fuente ?? (o.bbox ? `overpass bbox ${o.bbox.join(",")}` : "overpass Madrid (Q2807)");
  const cargaId = (await pool.query("INSERT INTO saas_osm_cargas (fuente, inicio) VALUES ($1,$2) RETURNING id", [etiqueta, carga])).rows[0].id as number;
  let elementos = 0;
  try {
    let lista: Elemento[];
    if (o.fuente) {
      // Solo para pruebas locales (worker/importar-osm.ts, nunca desde la API): le dice al bundler
      // de Next que no rastree el proyecto entero por esta lectura dinámica de archivo.
      lista = (JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ o.fuente, "utf8")) as { elements?: Elemento[] }).elements ?? [];
      if (!Array.isArray(lista)) throw new Error("El fichero no es una respuesta de Overpass (falta «elements»)");
    } else {
      log("Pidiendo los datos a Overpass (puede tardar varios minutos)…");
      lista = (await overpass(consultaMadrid(o.bbox), 6 * 60_000)).elements;
    }
    elementos = lista.length;
    const pois = new Map<string, Poi>();
    for (const el of lista) {
      const p = aPoi(el);
      if (p) pois.set(`${p.osm_tipo}/${p.osm_id}`, p);
    }
    const todos = [...pois.values()];
    for (let i = 0; i < todos.length; i += 2000) await guardar(todos.slice(i, i + 2000), carga);
    const completa = !o.bbox;
    let retirados = 0;
    if (completa && todos.length >= previos * 0.5) retirados = (await pool.query("DELETE FROM saas_osm_poi WHERE carga < $1", [carga])).rowCount ?? 0;
    else if (completa) log(`⚠ La carga trae ${todos.length} puntos y había ${previos}: no se retira nada por precaución.`);
    const estado = completa ? "completa" : "parcial";
    await pool.query("UPDATE saas_osm_cargas SET fin=now(), elementos=$2, guardados=$3, retirados=$4, estado=$5 WHERE id=$1", [cargaId, elementos, todos.length, retirados, estado]);
    return { elementos, guardados: todos.length, retirados, estado, cargaId };
  } catch (e) {
    await pool.query("UPDATE saas_osm_cargas SET fin=now(), elementos=$2, estado='fallida', error=$3 WHERE id=$1", [cargaId, elementos, (e as Error).message.slice(0, 500)]);
    throw e;
  }
}
