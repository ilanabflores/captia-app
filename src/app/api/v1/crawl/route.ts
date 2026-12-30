import { cuerpo, endpoint, respuesta } from "@/lib/api";
import { crearRun } from "@/lib/plataforma";

// Estilo Firecrawl: POST {url, limite?, profundidad?, incluir?, excluir?} → {id}; luego GET /api/v1/crawl/{id}
export const POST = endpoint(async (orgId, req) => {
  const run = await crearRun(orgId, "web-crawler", await cuerpo(req), "api");
  return respuesta({ success: true, id: run.id, url: `/api/v1/crawl/${run.id}` }, 201);
});
