import { endpoint, fallo, respuesta } from "@/lib/api";
import { ATRIBUCION } from "@/lib/censo";
import { buscarEmpresas } from "@/lib/empresas";
import { ATRIBUCION_OSM } from "@/lib/osm-import";

// GET /api/v1/empresas?q=zara&max=50 → marcas y locales de Madrid (censo oficial + OpenStreetMap) con web, teléfonos y redes.
export const GET = endpoint(async (_org, req) => {
  const p = new URL(req.url).searchParams;
  const q = (p.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) return fallo("Indica «q» con el nombre de la empresa (2 a 80 caracteres).");
  const max = Math.min(300, Math.max(1, Math.floor(Number(p.get("max"))) || 80));
  const r = await buscarEmpresas(q, max);
  return respuesta({ success: true, fuentes: [ATRIBUCION, ATRIBUCION_OSM], total: r.total, recortado: r.recortado, data: r.marcas });
});
