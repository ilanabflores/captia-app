import { orgActual } from "@/auth";
import { limitar } from "@/lib/rate-limit";
import { respuestaCsv } from "@/lib/csv";
import { enCache, recolectarConCache, SECTORES, ZONAS } from "@/lib/osm";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const org = await orgActual();
  if (!org) return new Response("No autorizado", { status: 401 });
  const p = new URL(req.url).searchParams;
  const sector = p.get("sector") ?? "";
  const zona = p.get("zona") ?? "";
  if (!(sector in SECTORES) || !(zona in ZONAS)) return new Response("Sector o zona desconocidos", { status: 400 });
  if (!enCache(sector, zona) && !limitar(`osm:${org}`, 10, 60 * 60 * 1000)) return new Response("Demasiadas búsquedas, prueba más tarde", { status: 429 });
  let empresas;
  try {
    empresas = await recolectarConCache(sector, zona);
  } catch (e) {
    return new Response((e as Error).message, { status: 502 });
  }
  const filas: (string | null)[][] = [["Empresa", "Sector", "Web", "Teléfono", "Email", "Dirección", "Redes (OpenStreetMap)", "Origen del dato", "Fecha de consulta"]];
  for (const e of empresas) {
    filas.push([e.nombre, e.sector, e.web, e.telefono, e.email, e.direccion, Object.values(e.redes).join(" "), `${e.origen.fuente} ${e.origen.id}`, e.origen.consultado]);
  }
  return respuestaCsv(`captia-${sector}-${zona}.csv`, filas);
}
