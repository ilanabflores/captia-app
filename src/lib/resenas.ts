// Reseñas de Google Maps con la API oficial «Places API (New)».
// IMPORTANTE: las condiciones de Google no permiten guardar su contenido (solo el place id). Por eso nada de esto va a la
// base de datos: se pide en vivo, se muestra con su atribución y se descarta. No añadas aquí ningún INSERT.
import { ErrorBusqueda } from "@/lib/places";
import { MAX_RESENAS_POR_LUGAR, type LugarConResenas, type Resena } from "@/lib/resenas-tipos";

export { ATRIBUCION_GOOGLE, MAX_RESENAS_POR_LUGAR, filasResenas, type LugarConResenas, type Resena } from "@/lib/resenas-tipos";

type TextoG = { text?: string; languageCode?: string };
type ResenaG = {
  rating?: number;
  text?: TextoG;
  originalText?: TextoG;
  relativePublishTimeDescription?: string;
  publishTime?: string;
  googleMapsUri?: string;
  authorAttribution?: { displayName?: string; uri?: string };
};
type LugarG = { id?: string; displayName?: TextoG; formattedAddress?: string; rating?: number; userRatingCount?: number; googleMapsUri?: string; reviews?: ResenaG[] };

/** Solo http(s): nunca se pasa a la pantalla un enlace «javascript:» u otro esquema que venga de fuera. */
const https = (u?: string): string | null => {
  try {
    const url = new URL(u ?? "");
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

/** Para pruebas se puede apuntar a un Google simulado; en producción se ignora para no enviar la clave a otro sitio. */
export const urlBase = () => (process.env.NODE_ENV === "production" ? undefined : process.env.GOOGLE_PLACES_BASE_URL) ?? "https://places.googleapis.com";
const base = urlBase;

const CAMPOS_LUGAR = "id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri,reviews";

export function aResena(r: ResenaG): Resena {
  const fecha = r.publishTime && !Number.isNaN(Date.parse(r.publishTime)) ? new Date(r.publishTime).toISOString() : null;
  const texto = r.text?.text ?? r.originalText?.text ?? "";
  return {
    autor: r.authorAttribution?.displayName?.trim() || "Usuario de Google",
    autorUrl: https(r.authorAttribution?.uri),
    estrellas: typeof r.rating === "number" && r.rating >= 1 && r.rating <= 5 ? r.rating : null,
    texto,
    textoOriginal: r.originalText?.text && r.originalText.text !== texto ? r.originalText.text : null,
    idiomaOriginal: r.originalText?.languageCode ?? r.text?.languageCode ?? null,
    fecha,
    hace: r.relativePublishTimeDescription ?? null,
    url: https(r.googleMapsUri),
  };
}

export function aLugar(p: LugarG): LugarConResenas | null {
  if (!p.id) return null;
  return {
    id: p.id,
    nombre: p.displayName?.text ?? "Sin nombre",
    direccion: p.formattedAddress ?? null,
    estrellas: typeof p.rating === "number" ? p.rating : null,
    total: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
    maps: https(p.googleMapsUri),
    resenas: (p.reviews ?? []).slice(0, MAX_RESENAS_POR_LUGAR).map(aResena),
  };
}

function errorDeGoogle(status: number): ErrorBusqueda {
  if (status === 400 || status === 401 || status === 403) return new ErrorBusqueda("Google rechazó la consulta. Revisa que la clave sea correcta, que «Places API (New)» esté activada y que el proyecto tenga facturación.");
  if (status === 404) return new ErrorBusqueda("Google no encontró ese lugar.");
  if (status === 429) return new ErrorBusqueda("Se alcanzó el límite de consultas en Google. Prueba más tarde.");
  return new ErrorBusqueda(`Google respondió con un error (${status}). Prueba otra vez.`);
}

async function pedir(url: string, init: RequestInit, clave: string, campos: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": clave, "X-Goog-FieldMask": campos },
    });
  } catch {
    throw new ErrorBusqueda("No se pudo conectar con Google. Prueba otra vez en un momento.");
  }
  if (!res.ok) throw errorDeGoogle(res.status);
  return res.json();
}

/** Busca negocios por texto («Hola Coffee Madrid») y devuelve cada uno con sus reseñas. Una sola petición a Google. */
export async function buscarConResenas(consulta: string, clave: string, max = 5): Promise<LugarConResenas[]> {
  const q = consulta.trim();
  if (q.length < 2 || q.length > 200) throw new ErrorBusqueda("Escribe el nombre del negocio (y la ciudad, para afinar).");
  const n = Math.min(20, Math.max(1, Math.floor(max) || 5));
  const datos = (await pedir(`${base()}/v1/places:searchText`, { method: "POST", body: JSON.stringify({ textQuery: q, languageCode: "es", pageSize: n }) }, clave, CAMPOS_LUGAR.split(",").map((c) => `places.${c}`).join(","))) as { places?: LugarG[] };
  return (datos.places ?? []).map(aLugar).filter((l): l is LugarConResenas => !!l).slice(0, n);
}

/** Reseñas de un lugar concreto a partir de su place id. */
export async function resenasDeLugar(placeId: string, clave: string): Promise<LugarConResenas> {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new ErrorBusqueda("El place id no tiene un formato válido.");
  const datos = (await pedir(`${base()}/v1/places/${encodeURIComponent(placeId)}?languageCode=es`, { method: "GET" }, clave, CAMPOS_LUGAR)) as LugarG;
  const l = aLugar(datos);
  if (!l) throw new ErrorBusqueda("Google no devolvió datos de ese lugar.");
  return l;
}
