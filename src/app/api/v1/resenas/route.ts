import { cuerpo, endpoint, fallo, respuesta } from "@/lib/api";
import { ErrorBusqueda } from "@/lib/places";
import { limitar } from "@/lib/rate-limit";
import { ATRIBUCION_GOOGLE, MAX_RESENAS_POR_LUGAR, buscarConResenas, resenasDeLugar } from "@/lib/resenas";

export const maxDuration = 30;

// POST {consulta:"Hola Coffee Madrid", max?:1-20}  ó  {placeId:"ChIJ…"}  → lugares con sus reseñas, EN VIVO.
// Las condiciones de Google prohíben almacenar este contenido: no se guarda en ningún dataset ni tabla.
// Comparte el límite de 30 consultas/hora por organización con el buscador de negocios (cuesta dinero en tu cuenta de Google).
export const POST = endpoint(async (orgId, req) => {
  const clave = process.env.GOOGLE_PLACES_API_KEY;
  if (!clave) return fallo("Falta configurar GOOGLE_PLACES_API_KEY en el servidor.", 503);
  const b = await cuerpo(req);
  const placeId = typeof b.placeId === "string" ? b.placeId.trim() : "";
  const consulta = typeof b.consulta === "string" ? b.consulta : "";
  if (!placeId && !consulta.trim()) return fallo("Indica «consulta» (nombre del negocio) o «placeId».");
  if (!limitar(`places:${orgId}`, 30, 60 * 60 * 1000)) return fallo("Demasiadas consultas a Google en la última hora. Prueba más tarde.", 429);
  try {
    const lugares = placeId ? [await resenasDeLugar(placeId, clave)] : await buscarConResenas(consulta, clave, Number(b.max) || 5);
    return respuesta({ success: true, atribucion: ATRIBUCION_GOOGLE, maxResenasPorLugar: MAX_RESENAS_POR_LUGAR, data: lugares });
  } catch (e) {
    if (e instanceof ErrorBusqueda) return fallo(e.message, 502);
    throw e;
  }
});
