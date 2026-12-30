import { z } from "zod";
import { SECTORES, ZONAS, recolectar } from "../../src/lib/osm";
import type { Actor, Contexto } from "./tipos";

const esquema = z.object({
  sector: z.string().refine((s) => s in SECTORES, "Sector desconocido"),
  zona: z.string().refine((z) => z in ZONAS, "Zona desconocida").default("sol"),
  radio: z.number().int().min(200).max(5000).default(1500),
  max: z.number().int().min(1).max(500).default(100),
});
type Entrada = z.infer<typeof esquema>;

export const empresasMadrid: Actor<Entrada> = {
  slug: "empresas-madrid",
  nombre: "Empresas de Madrid (OpenStreetMap)",
  descripcion: "Empresas reales por sector y barrio con web, teléfono y redes si OpenStreetMap los tiene. Datos abiertos (© colaboradores de OpenStreetMap, ODbL).",
  categoria: "empresas",
  esquema,
  campos: [
    { nombre: "sector", etiqueta: "Sector", tipo: "opcion", obligatorio: true, opciones: Object.entries(SECTORES).map(([valor, s]) => ({ valor, etiqueta: s.etiqueta })) },
    { nombre: "zona", etiqueta: "Zona", tipo: "opcion", defecto: "sol", opciones: Object.entries(ZONAS).map(([valor, z]) => ({ valor, etiqueta: z.etiqueta })) },
    { nombre: "radio", etiqueta: "Radio (metros)", tipo: "numero", defecto: 1500 },
    { nombre: "max", etiqueta: "Máximo de empresas", tipo: "numero", defecto: 100 },
  ],
  ejemplo: { sector: "cafeterias", zona: "malasana", max: 50 },
  async run(ctx: Contexto<Entrada>) {
    const { sector, zona, radio, max } = ctx.input;
    await ctx.log(`Buscando ${SECTORES[sector].etiqueta} cerca de ${ZONAS[zona].etiqueta}…`);
    const lista = await recolectar(sector, zona, radio, max);
    for (const e of lista) await ctx.push({ ...e });
    await ctx.log(`${lista.length} empresas`);
  },
};
