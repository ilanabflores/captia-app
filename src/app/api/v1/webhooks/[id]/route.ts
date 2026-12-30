import { endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { borrarWebhook, enviosDe } from "@/lib/webhooks";

export const GET = endpoint(async (orgId, _req, { id }) => (idValido(id) ? respuesta({ success: true, data: await enviosDe(orgId, id, 50) }) : fallo("Webhook no encontrado", 404)));
export const DELETE = endpoint(async (orgId, _req, { id }) => {
  if (!idValido(id)) return fallo("Webhook no encontrado", 404);
  await borrarWebhook(orgId, id);
  return respuesta({ success: true });
});
