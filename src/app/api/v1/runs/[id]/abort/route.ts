import { endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { abortarRun } from "@/lib/plataforma";

export const POST = endpoint(async (orgId, _req, { id }) => {
  const run = idValido(id) ? await abortarRun(orgId, id) : null;
  return run ? respuesta({ success: true, data: { id: run.id, estado: run.estado } }) : fallo("El run no existe o ya terminó", 404);
});
