import { cuerpo, endpoint, fallo, idValido, respuesta } from "@/lib/api";
import { activarProgramacion, borrarProgramacion } from "@/lib/plataforma";

// PATCH {activa: boolean} pausa o reanuda
export const PATCH = endpoint(async (orgId, req, { id }) => {
  const b = await cuerpo(req);
  if (typeof b.activa !== "boolean") return fallo("Indica «activa»: true o false");
  return idValido(id) && (await activarProgramacion(orgId, id, b.activa)) ? respuesta({ success: true }) : fallo("Programación no encontrada", 404);
});
export const DELETE = endpoint(async (orgId, _req, { id }) =>
  idValido(id) && (await borrarProgramacion(orgId, id)) ? respuesta({ success: true }) : fallo("Programación no encontrada", 404)
);
