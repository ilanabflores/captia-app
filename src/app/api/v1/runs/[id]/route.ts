import { endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { leerRun } from "@/lib/plataforma";

export const GET = endpoint(async (orgId, _req, { id }) => {
  const run = idValido(id) ? await leerRun(orgId, id) : null;
  if (!run) return fallo("Run no encontrado", 404);
  const { log, ...resto } = run;
  return respuesta({ success: true, data: { ...resto, datasetUrl: run.dataset_id ? `/api/v1/datasets/${run.dataset_id}/items` : null, log: log.slice(-4000) } });
});
