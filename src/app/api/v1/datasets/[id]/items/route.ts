import { aCsv } from "@/lib/csv";
import { endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { filasCsv, leerItems } from "@/lib/plataforma";

// ?format=json (por defecto) | jsonl | csv  ·  ?offset=0&limit=100 (máx. 1000)
export const GET = endpoint(async (orgId, req, { id }) => {
  if (!idValido(id)) return fallo("Dataset no encontrado", 404);
  const q = new URL(req.url).searchParams;
  const offset = Math.max(0, Number(q.get("offset")) || 0);
  const limit = Math.min(1000, Math.max(1, Number(q.get("limit")) || 100));
  const { items, total } = await leerItems(orgId, id, offset, limit);
  const formato = q.get("format") ?? "json";
  if (formato === "csv") return new Response(aCsv(filasCsv(items)), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="dataset-${id.slice(0, 8)}.csv"` } });
  if (formato === "jsonl") return new Response(items.map((i) => JSON.stringify(i)).join("\n"), { headers: { "Content-Type": "application/x-ndjson" } });
  return respuesta({ success: true, total, offset, limit, data: items });
});
