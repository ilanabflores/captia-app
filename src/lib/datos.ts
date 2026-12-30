// Lecturas del dashboard. Todas reciben un cliente de withOrg(): RLS limita las filas a la organización.
import type { PoolClient } from "pg";

export type Fuente = {
  id: string;
  competidor_id: string;
  tipo: string;
  url: string;
  frecuencia: string;
  activa: boolean;
  ultima_ejecucion: Date | null;
  ultimo_estado: string | null;
  ultimo_error: string | null;
};

export type Precio = { valor: number; moneda: string | null; fecha: Date };
export type Serie = { producto: string; puntos: Precio[] };

export type FichaNegocio = {
  descripcion: string | null;
  servicios: string[];
  telefonos: string[];
  emails: string[];
  direccion: string | null;
};

export type Empresa = {
  id: string;
  nombre: string;
  web: string | null;
  sector: string | null;
  series: Serie[];
  valoracion: number | null;
  resenas: number | null;
  redes: Record<string, string>;
  ficha: FichaNegocio | null;
  fuentes: Fuente[];
  alertas: { id: string; descripcion: string; creada_en: Date; url: string }[];
};

function leerRedes(texto: string | null): Record<string, string> {
  try {
    const j: unknown = JSON.parse(texto ?? "{}");
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    return Object.fromEntries(
      Object.entries(j).filter((e): e is [string, string] => typeof e[1] === "string" && /^https?:\/\//.test(e[1]))
    );
  } catch {
    return {};
  }
}

function leerFicha(texto: string | null): FichaNegocio | null {
  try {
    const j = JSON.parse(texto ?? "null") as Record<string, unknown> | null;
    if (!j || typeof j !== "object") return null;
    const lista = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
    return {
      descripcion: typeof j.descripcion === "string" ? j.descripcion : null,
      servicios: lista(j.servicios),
      telefonos: lista(j.telefonos),
      emails: lista(j.emails),
      direccion: typeof j.direccion === "string" ? j.direccion : null,
    };
  } catch {
    return null;
  }
}

/** Empresas de la organización (o solo una, si se pasa id) con sus métricas, fuentes y alertas. */
export async function leerEmpresas(c: PoolClient, id: string | null = null): Promise<Empresa[]> {
  const comps = await c.query(
    "SELECT id, nombre, web, sector FROM saas_competidores WHERE $1::uuid IS NULL OR id = $1 ORDER BY creado_en DESC",
    [id]
  );
  const ids = comps.rows.map((r) => r.id);
  if (!ids.length) return [];

  const fuentes = await c.query(
    "SELECT * FROM saas_fuentes WHERE competidor_id = ANY($1) ORDER BY tipo DESC, url",
    [ids]
  );
  const precios = await c.query(
    `SELECT competidor_id, etiqueta, valor_num, valor_texto, capturado_en FROM saas_metricas
     WHERE competidor_id = ANY($1) AND tipo = 'precio' AND valor_num IS NOT NULL
     ORDER BY capturado_en`,
    [ids]
  );
  const ultimas = await c.query(
    `SELECT DISTINCT ON (competidor_id, tipo) competidor_id, tipo, valor_num, valor_texto FROM saas_metricas
     WHERE competidor_id = ANY($1) AND tipo IN ('valoracion','resenas','redes')
     ORDER BY competidor_id, tipo, capturado_en DESC`,
    [ids]
  );
  const alertas = await c.query(
    `SELECT a.id, a.descripcion, a.creada_en, f.url, f.competidor_id
     FROM saas_alertas a JOIN saas_fuentes f ON f.id = a.fuente_id
     WHERE f.competidor_id = ANY($1) ORDER BY a.creada_en DESC`,
    [ids]
  );

  const analisis = await c.query(
    `SELECT DISTINCT ON (competidor_id) competidor_id, servicios FROM saas_analisis
     WHERE competidor_id = ANY($1) ORDER BY competidor_id, creado_en DESC`,
    [ids]
  );

  return comps.rows.map((comp) => {
    const series = new Map<string, Precio[]>();
    for (const p of precios.rows.filter((r) => r.competidor_id === comp.id)) {
      const nombre = p.etiqueta ?? "Producto sin nombre";
      if (!series.has(nombre)) series.set(nombre, []);
      series.get(nombre)!.push({ valor: Number(p.valor_num), moneda: p.valor_texto, fecha: p.capturado_en });
    }
    const ultima = (tipo: string) => ultimas.rows.find((r) => r.competidor_id === comp.id && r.tipo === tipo);
    const num = (tipo: string) => (ultima(tipo)?.valor_num != null ? Number(ultima(tipo)!.valor_num) : null);
    return {
      id: comp.id,
      nombre: comp.nombre,
      web: comp.web,
      sector: comp.sector ?? null,
      series: [...series]
        .map(([producto, puntos]) => ({ producto, puntos }))
        .sort((a, b) => b.puntos.at(-1)!.fecha.getTime() - a.puntos.at(-1)!.fecha.getTime()),
      valoracion: num("valoracion"),
      resenas: num("resenas"),
      redes: leerRedes(ultima("redes")?.valor_texto ?? null),
      ficha: leerFicha(analisis.rows.find((r) => r.competidor_id === comp.id)?.servicios ?? null),
      fuentes: (fuentes.rows as Fuente[]).filter((f) => f.competidor_id === comp.id),
      alertas: alertas.rows.filter((a) => a.competidor_id === comp.id),
    };
  });
}
