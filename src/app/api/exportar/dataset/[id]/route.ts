import { z } from "zod";
import { orgActual } from "@/auth";
import { aCsv } from "@/lib/csv";
import { filasCsv, leerItems } from "@/lib/plataforma";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const org = await orgActual();
  if (!org) return new Response("No autorizado", { status: 401 });
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return new Response("No encontrado", { status: 404 });
  const { items } = await leerItems(org, id, 0, 50_000);
  const nombre = `captia-${id.slice(0, 8)}`;
  if (new URL(req.url).searchParams.get("format") === "json") {
    return new Response(JSON.stringify(items, null, 1), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${nombre}.json"` } });
  }
  return new Response(aCsv(filasCsv(items)), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nombre}.csv"` } });
}
