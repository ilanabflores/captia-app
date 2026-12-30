import { endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { leerItems, leerRun } from "@/lib/plataforma";

const ESTADO = { QUEUED: "scraping", RUNNING: "scraping", ABORTING: "cancelled", SUCCEEDED: "completed", FAILED: "failed", ABORTED: "cancelled" } as const;

export const GET = endpoint(async (orgId, req, { id }) => {
  const run = idValido(id) ? await leerRun(orgId, id) : null;
  if (!run) return fallo("Crawl no encontrado", 404);
  const q = new URL(req.url).searchParams;
  const { items, total } = run.dataset_id ? await leerItems(orgId, run.dataset_id, Number(q.get("offset")) || 0, Math.min(100, Number(q.get("limit")) || 100)) : { items: [], total: 0 };
  return respuesta({ success: true, status: ESTADO[run.estado], total: Number((run.input as { limite?: number }).limite ?? 0), completed: total, error: run.error, data: items });
});
