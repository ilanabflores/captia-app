// Buscador de empresas de Madrid: nombre → locales del censo oficial cruzados con OpenStreetMap, agrupados por marca.
// Son datos de referencia públicos (sin RLS): cualquier organización puede consultarlos.
import { pool } from "@/lib/db";
import { mejorCoincidencia } from "@/lib/enlazar";
import { normalizar } from "@/lib/censo";
import { normalizarTelefonos } from "@/lib/osm-import";

export type Local = {
  idLocal: number;
  nombre: string;
  direccion: string;
  distrito: string;
  barrio: string;
  actividad: string;
  lat: number | null;
  lon: number | null;
  web: string | null;
  telefonos: string[];
  emails: string[];
  redes: Record<string, string>;
  cruce: { confianza: "alta" | "media"; distanciaM: number; osm: string } | null;
};

export type Marca = {
  clave: string;
  nombre: string;
  locales: Local[];
  /** La web que más se repite entre sus locales (en una cadena es la web de la marca). */
  web: string | null;
  telefonos: string[];
  redes: Record<string, string>;
  actividad: string;
  cruzados: number;
};

export const MAX_RESULTADOS = 80;

/** Texto del usuario → patrón LIKE sin tildes y con los comodines propios escapados. */
export function patron(texto: string): string {
  return "%" + normalizar(texto).replace(/[\\%_]/g, (c) => "\\" + c) + "%";
}

const masFrecuente = (xs: (string | null | undefined)[]): string | null => {
  const n = new Map<string, number>();
  for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** Qué tan bien encaja un nombre con lo buscado: igual (0), empieza por ello (1), tiene esa palabra exacta (2), una palabra empieza por ello (3), lo contiene (4). */
export function rangoNombre(nombre: string, q: string): number {
  const n = normalizar(nombre), b = normalizar(q);
  if (!b) return 4;
  if (n === b) return 0;
  if (n.startsWith(b)) return 1;
  const palabras = n.split(/[^a-z0-9ñ]+/);
  if (palabras.includes(b)) return 2;
  return palabras.some((w) => w.startsWith(b)) ? 3 : 4;
}

/** Agrupa por marca: mismo nombre comercial normalizado. Orden: mejor encaje con lo buscado y, a igualdad, más locales primero. */
export function agruparMarcas(locales: Local[], q = ""): Marca[] {
  const por = new Map<string, Local[]>();
  for (const l of locales) {
    const k = normalizar(l.nombre) || `local-${l.idLocal}`;
    por.set(k, [...(por.get(k) ?? []), l]);
  }
  return [...por]
    .map(([clave, ls]) => {
      const redes: Record<string, string> = {};
      for (const l of ls) for (const [r, u] of Object.entries(l.redes)) if (!redes[r]) redes[r] = u;
      return {
        clave,
        nombre: masFrecuente(ls.map((l) => l.nombre)) ?? ls[0].nombre,
        locales: ls,
        web: masFrecuente(ls.map((l) => l.web)),
        telefonos: [...new Set(ls.flatMap((l) => l.telefonos))].slice(0, 6),
        redes,
        actividad: masFrecuente(ls.map((l) => l.actividad)) ?? "",
        cruzados: ls.filter((l) => l.cruce).length,
      };
    })
    .sort((a, b) => rangoNombre(a.nombre, q) - rangoNombre(b.nombre, q) || b.locales.length - a.locales.length || a.nombre.localeCompare(b.nombre, "es"));
}

/** Busca locales abiertos por nombre comercial. Los nombres que empiezan por lo escrito salen antes. */
export async function buscarEmpresas(texto: string, max = MAX_RESULTADOS): Promise<{ marcas: Marca[]; total: number; recortado: boolean }> {
  const q = normalizar(texto);
  if (q.length < 2 || q.length > 80) return { marcas: [], total: 0, recortado: false };
  const lim = Math.min(Math.max(1, Math.floor(max)), 300);
  const { rows } = await pool.query(
    `SELECT id_local, min(rotulo) AS rotulo, min(rotulo_n) AS rotulo_n, min(direccion) AS direccion, min(distrito) AS distrito, min(barrio) AS barrio,
            min(lat) AS lat, min(lon) AS lon, min(epigrafe) AS epigrafe
       FROM saas_censo_locales
      WHERE situacion = 'Abierto' AND rotulo_n LIKE $1
      GROUP BY id_local
      ORDER BY (min(rotulo_n) = $2) DESC, (min(rotulo_n) LIKE $3) DESC, length(min(rotulo_n)), id_local
      LIMIT $4`,
    [patron(q), q, patron(q).slice(1), lim + 1]
  );
  const recortado = rows.length > lim;
  const locales = rows.slice(0, lim);
  const conPos = locales.filter((r) => r.lat != null && r.lon != null);
  let pois: { nombre: string; nombre_n: string; lat: number; lon: number; web: string | null; telefono: string | null; email: string | null; redes: Record<string, string>; osm_tipo: string; osm_id: string }[] = [];
  if (conPos.length) {
    const lats = conPos.map((r) => Number(r.lat)), lons = conPos.map((r) => Number(r.lon));
    const m = 0.003; // ≈ 330 m: más que el radio máximo de cruce
    pois = (await pool.query(
      `SELECT nombre, nombre_n, lat, lon, web, telefono, email, redes, osm_tipo, osm_id FROM saas_osm_poi
        WHERE lat BETWEEN $1 AND $2 AND lon BETWEEN $3 AND $4`,
      [Math.min(...lats) - m, Math.max(...lats) + m, Math.min(...lons) - m, Math.max(...lons) + m]
    )).rows;
  }
  const salida: Local[] = locales.map((r) => {
    const pos = r.lat != null && r.lon != null ? { lat: Number(r.lat), lon: Number(r.lon) } : null;
    const cerca = pos ? pois.filter((p) => Math.abs(p.lat - pos.lat) < 0.003 && Math.abs(p.lon - pos.lon) < 0.004) : [];
    const c = pos && r.rotulo_n ? mejorCoincidencia(r.rotulo_n, pos, cerca) : null;
    const p = c?.candidato;
    return {
      idLocal: Number(r.id_local), nombre: r.rotulo ?? "", direccion: r.direccion ?? "", distrito: r.distrito ?? "", barrio: r.barrio ?? "", actividad: r.epigrafe ?? "",
      lat: pos?.lat ?? null, lon: pos?.lon ?? null,
      web: p?.web ?? null,
      telefonos: p?.telefono ? p.telefono.split(";").map((t: string) => normalizarTelefonos(t) ?? "").flatMap((t: string) => t.split(";")).filter(Boolean) : [],
      emails: p?.email ? [p.email] : [],
      redes: (p?.redes as Record<string, string>) ?? {},
      cruce: c && p ? { confianza: c.confianza, distanciaM: c.distancia, osm: `https://www.openstreetmap.org/${p.osm_tipo}/${p.osm_id}` } : null,
    };
  });
  return { marcas: agruparMarcas(salida, q), total: salida.length, recortado };
}
