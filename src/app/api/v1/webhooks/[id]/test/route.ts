import { endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { encolarPrueba } from "@/lib/webhooks";

// Deja en cola un evento WEBHOOK.TEST: lo envía el ejecutor (npm run runs) en unos segundos
export const POST = endpoint(async (orgId, _req, { id }) =>
  idValido(id) && (await encolarPrueba(orgId, id)) ? respuesta({ success: true }) : fallo("Webhook no encontrado", 404)
);
