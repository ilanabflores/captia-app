import { orgActual } from "@/auth";
import { withOrg } from "@/lib/db";
import { leerEmpresas } from "@/lib/datos";
import { respuestaCsv } from "@/lib/csv";
import { NOMBRES_REDES } from "@/components/ui";

export const dynamic = "force-dynamic";

export async function GET() {
  const org = await orgActual();
  if (!org) return new Response("No autorizado", { status: 401 });
  const empresas = await withOrg(org, (c) => leerEmpresas(c));
  const redes = ["instagram", "facebook", "linkedin", "tiktok", "x", "youtube", "google"];
  const filas: (string | number | null)[][] = [
    ["Empresa", "Sector", "Web", "Descripción", "Teléfono", "Email", "Dirección", ...redes.map((r) => NOMBRES_REDES[r]), "Estado de la web", "Último precio"],
  ];
  for (const e of empresas) {
    const w = e.fuentes.find((f) => f.tipo === "web");
    const s = e.series[0];
    filas.push([
      e.nombre, e.sector, e.web, e.ficha?.descripcion ?? "", e.ficha?.telefonos.join(" / ") ?? "", e.ficha?.emails.join(" / ") ?? "", e.ficha?.direccion ?? "",
      ...redes.map((r) => e.redes[r] ?? ""),
      w?.ultimo_estado ?? "pendiente",
      s ? `${s.puntos.at(-1)!.valor} ${s.puntos.at(-1)!.moneda ?? ""} (${s.producto})`.trim() : "",
    ]);
  }
  return respuestaCsv(`captia-competidores-${new Date().toISOString().slice(0, 10)}.csv`, filas);
}
