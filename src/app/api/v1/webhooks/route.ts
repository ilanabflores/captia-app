import { cuerpo, endpoint, fallo, respuesta } from "@/lib/api";
import { crearWebhook, ErrorWebhook, EVENTOS, listarWebhooks } from "@/lib/webhooks";

export const GET = endpoint(async (orgId) => respuesta({ success: true, eventosPosibles: EVENTOS, data: await listarWebhooks(orgId) }));

// POST {url, eventos:["RUN.SUCCEEDED",…], actor?} → devuelve el secreto UNA vez (úsalo para verificar la firma)
export const POST = endpoint(async (orgId, req) => {
  const b = await cuerpo(req);
  try {
    const w = await crearWebhook(orgId, String(b.url ?? ""), Array.isArray(b.eventos) ? b.eventos.map(String) : [], typeof b.actor === "string" ? b.actor : null);
    return respuesta({ success: true, data: { id: w.id, secreto: w.secreto } }, 201);
  } catch (e) {
    if (e instanceof ErrorWebhook) return fallo(e.message);
    throw e;
  }
});
