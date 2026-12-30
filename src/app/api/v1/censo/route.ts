import { endpoint, respuesta } from "@/lib/api";
import { pool } from "@/lib/db";
import { ATRIBUCION } from "@/lib/censo";
import { patronLike } from "../../../../../worker/actors/censo-madrid";

// GET /api/v1/censo            → resumen (locales, última carga, divisiones más habituales)
// GET /api/v1/censo?q=cafeter  → actividades (epígrafes) que contienen el texto, con nº de locales abiertos
export const GET = endpoint(async (_org, req) => {
  const q = new URL(req.url).searchParams.get("q")?.trim().slice(0, 80);
  if (q) {
    const { rows } = await pool.query(
      `SELECT epigrafe, division, count(DISTINCT id_local)::int AS locales FROM saas_censo_locales
       WHERE situacion = 'Abierto' AND texto_n LIKE $1 GROUP BY epigrafe, division ORDER BY locales DESC LIMIT 50`,
      [patronLike(q)]
    );
    return respuesta({ success: true, data: rows });
  }
  const [resumen, top, carga] = await Promise.all([
    pool.query("SELECT count(DISTINCT id_local)::int AS locales, count(DISTINCT id_local) FILTER (WHERE situacion = 'Abierto')::int AS abiertos FROM saas_censo_locales"),
    pool.query("SELECT division, count(DISTINCT id_local)::int AS locales FROM saas_censo_locales WHERE situacion = 'Abierto' GROUP BY division ORDER BY locales DESC LIMIT 15"),
    pool.query("SELECT inicio, fin, filas, estado FROM saas_censo_cargas WHERE estado IN ('completa','parcial') ORDER BY id DESC LIMIT 1"),
  ]);
  return respuesta({ success: true, fuente: ATRIBUCION, ...resumen.rows[0], ultimaCarga: carga.rows[0] ?? null, divisiones: top.rows });
});
