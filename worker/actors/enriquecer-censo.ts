import { z } from "zod";
import { pool } from "../../src/lib/db";
import { ATRIBUCION } from "../../src/lib/censo";
import { mejorCoincidencia } from "../../src/lib/enlazar";
import { ATRIBUCION_OSM, normalizarTelefonos } from "../../src/lib/osm-import";
import { censoMadrid, filtroCenso, DISTRITOS } from "./censo-madrid";
import { leerComoFirecrawl } from "./web-scraper";
import type { Actor, Contexto } from "./tipos";

export const MAX_ENRIQUECER = 5000;
const esquema = z.object({
  actividad: z.string().max(100).optional(),
  nombre: z.string().max(100).optional(),
  distritos: z.array(z.string().refine((d) => d in DISTRITOS, "Distrito desconocido")).max(21).default([]),
  barrio: z.string().max(60).optional(),
  situacion: z.enum(["abierto", "cualquiera"]).default("abierto"),
  max: z.number().int().min(1).max(MAX_ENRIQUECER).default(200),
  leerWebs: z.boolean().default(false),
  maxWebs: z.number().int().min(0).max(300).default(50),
  soloConCoincidencia: z.boolean().default(false),
});
type Entrada = z.infer<typeof esquema>;

type Poi = { osm_tipo: string; osm_id: string | number; nombre: string; nombre_n: string; lat: number; lon: number; web: string | null; telefono: string | null; email: string | null; redes: Record<string, string> };
const CELDA = 0.004; // ≈ 340-440 m: con las 8 vecinas cubre de sobra el radio máximo de cruce (200 m)
const celda = (lat: number, lon: number) => `${Math.floor(lat / CELDA)}:${Math.floor(lon / CELDA)}`;
const REDES = ["instagram", "facebook", "tiktok", "x", "youtube", "linkedin"];

export const enriquecerCenso: Actor<Entrada> = {
  slug: "enriquecer-censo",
  nombre: "Enriquecer locales de Madrid (web, teléfono, redes)",
  descripcion:
    "Toma locales del censo oficial y les busca web, teléfono, email y redes cruzándolos con OpenStreetMap por nombre y distancia (con nivel de confianza). Opcionalmente lee las webs encontradas para añadir contacto. Solo usa fuentes abiertas y respeta robots.txt; no raspa Google ni redes sociales.",
  categoria: "empresas",
  esquema,
  campos: [
    ...censoMadrid.campos.filter((c) => c.nombre !== "max"),
    { nombre: "max", etiqueta: "Máximo de locales", tipo: "numero", defecto: 200, ayuda: `Hasta ${MAX_ENRIQUECER.toLocaleString("es-ES")}` },
    { nombre: "soloConCoincidencia", etiqueta: "Solo los que se han podido cruzar", tipo: "casilla", defecto: false, ayuda: "Quita del resultado los locales sin datos de contacto" },
    { nombre: "leerWebs", etiqueta: "Leer también las webs encontradas", tipo: "casilla", defecto: false, ayuda: "Añade teléfonos, emails y redes que aparezcan en la propia web. Es lento: una web nueva cada ~5 s." },
    { nombre: "maxWebs", etiqueta: "Máximo de webs a leer", tipo: "numero", defecto: 50, ayuda: "Hasta 300; las que comparten web (cadenas) cuentan una vez" },
  ],
  ejemplo: { actividad: "cafeter", distritos: ["centro"], max: 200, leerWebs: true, maxWebs: 30 },
  async run(ctx: Contexto<Entrada>) {
    const e = ctx.input;
    const [censo, osm] = await Promise.all([pool.query("SELECT count(*) FROM saas_censo_locales"), pool.query("SELECT count(*) FROM saas_osm_poi")]);
    if (!Number(censo.rows[0].count)) throw new Error("El censo no está importado. Pide al administrador «npm run censo:importar».");
    if (!Number(osm.rows[0].count)) throw new Error("Los datos de OpenStreetMap no están importados. Pide al administrador «npm run osm:importar».");

    const f = filtroCenso(e);
    const { rows: locales } = await pool.query(
      `SELECT id_local, rotulo, rotulo_n, direccion, barrio, distrito, cod_postal, lat, lon, situacion, array_agg(DISTINCT epigrafe ORDER BY epigrafe) AS actividades
       FROM saas_censo_locales ${f.sql}
       GROUP BY id_local, rotulo, rotulo_n, direccion, barrio, distrito, cod_postal, lat, lon, situacion
       ORDER BY id_local LIMIT $${f.params.length + 1}`,
      [...f.params, e.max]
    );
    await ctx.log(`${locales.length} locales del censo`);
    if (!locales.length) return;

    // Todos los puntos de OSM de la zona, de una vez, indexados por cuadrícula (una consulta, no una por local)
    const conPos = locales.filter((l) => l.lat != null && l.rotulo_n);
    const rejilla = new Map<string, Poi[]>();
    if (conPos.length) {
      const lats = conPos.map((l) => l.lat as number), lons = conPos.map((l) => l.lon as number);
      const pad = 0.004;
      const { rows } = await pool.query("SELECT * FROM saas_osm_poi WHERE lat BETWEEN $1 AND $2 AND lon BETWEEN $3 AND $4", [Math.min(...lats) - pad, Math.max(...lats) + pad, Math.min(...lons) - pad, Math.max(...lons) + pad]);
      for (const p of rows as Poi[]) {
        const k = celda(p.lat, p.lon);
        (rejilla.get(k) ?? rejilla.set(k, []).get(k)!).push(p);
      }
      await ctx.log(`${rows.length} puntos de OpenStreetMap en la zona`);
    }
    const cercanos = (lat: number, lon: number): Poi[] => {
      const a = Math.floor(lat / CELDA), b = Math.floor(lon / CELDA);
      const r: Poi[] = [];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) r.push(...(rejilla.get(`${a + i}:${b + j}`) ?? []));
      return r;
    };

    // Lectura opcional de webs, con caché por URL (las cadenas comparten web) y tope de webs distintas
    const cache = new Map<string, { telefonos: string[]; emails: string[]; redes: Record<string, string> } | string>();
    let leidas = 0;
    const leerWeb = async (url: string) => {
      if (cache.has(url)) return cache.get(url)!;
      if (leidas >= e.maxWebs) return "límite de webs alcanzado";
      leidas++;
      const r = await leerComoFirecrawl(url, { formatos: ["contacto"], soloPrincipal: true }).catch((x) => ({ ok: false as const, url, estado: "error", error: (x as Error).message }));
      const c = r.ok ? (r.item.contacto as { telefonos: string[]; emails: string[]; redes: Record<string, string> }) : `${r.estado}: ${r.error}`;
      cache.set(url, c);
      await ctx.log(`web ${leidas}/${e.maxWebs} · ${url} · ${typeof c === "string" ? c : "leída"}`);
      return c;
    };

    const stats = { cruzados: 0, conWeb: 0, conTelefono: 0, conEmail: 0, conRedes: 0, webs: 0 };
    for (let i = 0; i < locales.length; i += 50) {
      if (await ctx.abortado()) return;
      const items: Record<string, unknown>[] = [];
      for (const l of locales.slice(i, i + 50)) {
        const base = { idLocal: Number(l.id_local), nombre: l.rotulo, direccion: l.direccion, barrio: l.barrio, distrito: l.distrito, codigoPostal: l.cod_postal, lat: l.lat, lon: l.lon, situacion: l.situacion, actividades: l.actividades };
        const m = l.lat != null && l.rotulo_n ? mejorCoincidencia(l.rotulo_n, { lat: l.lat, lon: l.lon }, cercanos(l.lat, l.lon)) : null;
        if (!m) {
          if (!e.soloConCoincidencia) items.push({ ...base, web: null, telefonos: [], emails: [], ...Object.fromEntries(REDES.map((r) => [r, null])), cruce: { estado: l.lat == null ? "sin coordenadas" : "sin coincidencia" }, fuentes: [ATRIBUCION] });
          continue;
        }
        const p = m.candidato;
        const telefonos = new Set<string>(p.telefono ? p.telefono.split(";") : []);
        const emails = new Set<string>(p.email ? [p.email] : []);
        const redes: Record<string, string> = { ...p.redes };
        let webLeida: string | boolean = false;
        if (e.leerWebs && p.web) {
          const c = await leerWeb(p.web);
          if (typeof c === "string") webLeida = c;
          else {
            webLeida = true;
            for (const t of c.telefonos) { const n = normalizarTelefonos(t); if (n) n.split(";").forEach((x) => telefonos.add(x)); }
            c.emails.forEach((x) => emails.add(x.toLowerCase()));
            for (const [r, u] of Object.entries(c.redes)) if (!redes[r]) redes[r] = u;
          }
        }
        stats.cruzados++;
        if (p.web) stats.conWeb++;
        if (telefonos.size) stats.conTelefono++;
        if (emails.size) stats.conEmail++;
        if (Object.keys(redes).length) stats.conRedes++;
        items.push({
          ...base,
          web: p.web, telefonos: [...telefonos], emails: [...emails], ...Object.fromEntries(REDES.map((r) => [r, redes[r] ?? null])),
          cruce: { estado: "cruzado", confianza: m.confianza, distanciaM: m.distancia, similitud: m.similitud, osmNombre: p.nombre, osmUrl: `https://www.openstreetmap.org/${p.osm_tipo}/${p.osm_id}`, webLeida },
          fuentes: [ATRIBUCION, ATRIBUCION_OSM],
        });
      }
      stats.webs = leidas;
      await ctx.pushMany(items);
    }
    await ctx.log(`Cruzados ${stats.cruzados}/${locales.length} · con web ${stats.conWeb} · con teléfono ${stats.conTelefono} · con email ${stats.conEmail} · con redes ${stats.conRedes} · webs leídas ${stats.webs}`);
  },
};
