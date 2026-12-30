import { endpoint, cuerpo, respuesta } from "@/lib/api";
import { crearRun, listarRuns } from "@/lib/plataforma";

// POST: lanza el actor con la entrada del cuerpo (devuelve el run al instante, se ejecuta en segundo plano)
export const POST = endpoint(async (orgId, req, { slug }) => {
  const run = await crearRun(orgId, slug, await cuerpo(req), "api");
  return respuesta({ success: true, data: { id: run.id, estado: run.estado, url: `/api/v1/runs/${run.id}` } }, 201);
});
export const GET = endpoint(async (orgId, _req, { slug }) => respuesta({ success: true, data: await listarRuns(orgId, 50, slug) }));
