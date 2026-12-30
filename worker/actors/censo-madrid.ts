import { z } from "zod";
import { pool } from "../../src/lib/db";
import { ATRIBUCION, normalizar } from "../../src/lib/censo";
import type { Actor, Contexto } from "./tipos";

export const DISTRITOS: Record<string, string> = {
  centro: "Centro", arganzuela: "Arganzuela", retiro: "Retiro", salamanca: "Salamanca", chamartin: "Chamartín", tetuan: "Tetuán", chamberi: "Chamberí",
  "fuencarral-el pardo": "Fuencarral-El Pardo", "moncloa-aravaca": "Moncloa-Aravaca", latina: "Latina", carabanchel: "Carabanchel", usera: "Usera",
  "puente de vallecas": "Puente de Vallecas", moratalaz: "Moratalaz", "ciudad lineal": "Ciudad Lineal", hortaleza: "Hortaleza", villaverde: "Villaverde",
  "villa de vallecas": "Villa de Vallecas", vicalvaro: "Vicálvaro", "san blas-canillejas": "San Blas-Canillejas", barajas: "Barajas",
};
export const MAX_CENSO = 100_000;

const esquema = z.object({
  actividad: z.string().max(100).optional(), // «cafeter», «peluquer», «hostelería»…
  nombre: z.string().max(100).optional(), // parte del rótulo
  distritos: z.array(z.string().refine((d) => d in DISTRITOS, "Distrito desconocido")).max(21).default([]),
  barrio: z.string().max(60).optional(),
  situacion: z.enum(["abierto", "cualquiera"]).default("abierto"),
  max: z.number().int().min(1).max(MAX_CENSO).default(500),
});
type Entrada = z.infer<typeof esquema>;

export type Filtro = { sql: string; params: unknown[] };

/** Texto del usuario → patrón LIKE sin tildes, con los comodines propios escapados. */
export function patronLike(texto: string): string {
  return "%" + normalizar(texto).split("\\").join("\\\\").split("%").join("\\%").split("_").join("\\_") + "%";
}

/** WHERE parametrizado a partir de la entrada: el texto del usuario nunca se concatena en el SQL. */
export function filtroCenso(e: Pick<Entrada, "actividad" | "nombre" | "distritos" | "barrio" | "situacion">): Filtro {
  const w: string[] = [];
  const p: unknown[] = [];
  const add = (cond: string, v: unknown) => {
    p.push(v);
    w.push(cond.replace("?", `$${p.length}`));
  };
  if (e.situacion === "abierto") add("situacion = ?", "Abierto");
  if (e.actividad?.trim()) add("texto_n LIKE ?", patronLike(e.actividad));
  if (e.nombre?.trim()) add("rotulo_n LIKE ?", patronLike(e.nombre));
  if (e.barrio?.trim()) add("lower(translate(barrio, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')) LIKE ?", patronLike(e.barrio));
  if (e.distritos.length) add("distrito_n = ANY(?)", e.distritos);
  return { sql: w.length ? "WHERE " + w.join(" AND ") : "", params: p };
}

export const censoMadrid: Actor<Entrada> = {
  slug: "censo-madrid",
  nombre: "Censo de locales de Madrid (oficial)",
  descripcion:
    "Locales y actividades económicas del Ayuntamiento de Madrid: nombre comercial, dirección, barrio, coordenadas y actividad. Datos abiertos (CC BY 4.0). No incluye web, teléfono ni email: encadena con el Web Scraper para completarlos.",
  categoria: "empresas",
  esquema,
  campos: [
    { nombre: "actividad", etiqueta: "Actividad contiene", tipo: "texto", ayuda: "p. ej. cafeter, peluquer, restaurante, hotel, hostelería. Las tildes dan igual." },
    { nombre: "nombre", etiqueta: "Nombre comercial contiene", tipo: "texto" },
    { nombre: "distritos", etiqueta: "Distritos", tipo: "lista", ayuda: "Uno por línea. Vacío = todo Madrid. Valores: " + Object.keys(DISTRITOS).join(", ") },
    { nombre: "barrio", etiqueta: "Barrio contiene", tipo: "texto", ayuda: "p. ej. malasaña, justicia" },
    { nombre: "situacion", etiqueta: "Situación", tipo: "opcion", defecto: "abierto", opciones: [{ valor: "abierto", etiqueta: "Solo abiertos" }, { valor: "cualquiera", etiqueta: "Cualquiera (incluye cerrados y bajas)" }] },
    { nombre: "max", etiqueta: "Máximo de locales", tipo: "numero", defecto: 500, ayuda: `Hasta ${MAX_CENSO.toLocaleString("es-ES")}` },
  ],
  ejemplo: { actividad: "cafeter", distritos: ["centro", "chamberi"], max: 1000 },
  async run(ctx: Contexto<Entrada>) {
    const { max } = ctx.input;
    const hay = Number((await pool.query("SELECT count(*) FROM saas_censo_locales")).rows[0].count);
    if (!hay) throw new Error("El censo todavía no está importado en este servidor. Pide al administrador que ejecute «npm run censo:importar».");
    const f = filtroCenso(ctx.input);
    const { rows } = await pool.query(
      `SELECT id_local, rotulo, direccion, barrio, distrito, cod_postal, lat, lon, situacion, min(seccion) AS seccion,
              array_agg(DISTINCT epigrafe ORDER BY epigrafe) AS actividades
       FROM saas_censo_locales ${f.sql}
       GROUP BY id_local, rotulo, direccion, barrio, distrito, cod_postal, lat, lon, situacion
       ORDER BY id_local LIMIT $${f.params.length + 1}`,
      [...f.params, max]
    );
    await ctx.log(`${rows.length} locales encontrados`);
    for (let i = 0; i < rows.length; i += 1000) {
      if (await ctx.abortado()) return;
      await ctx.pushMany(
        rows.slice(i, i + 1000).map((r) => ({
          idLocal: Number(r.id_local), nombre: r.rotulo, direccion: r.direccion, barrio: r.barrio, distrito: r.distrito, codigoPostal: r.cod_postal,
          lat: r.lat, lon: r.lon, situacion: r.situacion, seccion: r.seccion, actividades: r.actividades,
          mapa: r.lat != null ? `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=19/${r.lat}/${r.lon}` : null,
          fuente: ATRIBUCION,
        }))
      );
    }
  },
};
