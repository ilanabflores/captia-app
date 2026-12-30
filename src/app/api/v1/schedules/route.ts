import { cuerpo, endpoint, respuesta } from "@/lib/api";
import { crearProgramacion, listarProgramaciones } from "@/lib/plataforma";

export const GET = endpoint(async (orgId) => respuesta({ success: true, data: await listarProgramaciones(orgId) }));

// POST {actor, input, cadaMinutos (≥60), nombre?} → crea la programación; el primer run sale en el siguiente minuto
export const POST = endpoint(async (orgId, req) => {
  const b = await cuerpo(req);
  const p = await crearProgramacion(orgId, String(b.actor ?? ""), b.input ?? {}, Number(b.cadaMinutos), String(b.nombre ?? ""));
  return respuesta({ success: true, data: p }, 201);
});
