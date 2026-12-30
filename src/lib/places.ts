// Búsqueda de negocios con la API oficial de Google Places (New).
// Las condiciones de Google no permiten guardar estos datos (salvo el place id): se muestran en vivo y no van a la base.
import { claveWeb } from "@/lib/competidores";

export type Negocio = {
  id: string;
  nombre: string;
  direccion: string | null;
  web: string | null;
  soloRedes: boolean;
  estrellas: number | null;
  resenas: number | null;
  telefono: string | null;
  maps: string | null;
};

export class ErrorBusqueda extends Error {}

const REDES = /(^|\.)(instagram\.com|facebook\.com|tiktok\.com|x\.com|twitter\.com|linkedin\.com|youtube\.com|linktr\.ee|wa\.me)$/;

type Lugar = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  nationalPhoneNumber?: string;
  googleMapsUri?: string;
};

export async function buscarNegocios(consulta: string, clave: string): Promise<Negocio[]> {
  let res: Response;
  try {
    res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": clave,
        "X-Goog-FieldMask":
          "places.id,places.displayName,places.formattedAddress,places.websiteUri,places.rating,places.userRatingCount,places.nationalPhoneNumber,places.googleMapsUri",
      },
      body: JSON.stringify({ textQuery: consulta, languageCode: "es", pageSize: 20 }),
    });
  } catch {
    throw new ErrorBusqueda("No se pudo conectar con Google. Prueba otra vez en un momento.");
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    throw new ErrorBusqueda("Google rechazó la búsqueda. Revisa que la clave esté bien copiada, que «Places API (New)» esté activada y que el proyecto tenga facturación.");
  }
  if (res.status === 429) throw new ErrorBusqueda("Se alcanzó el límite de búsquedas en Google. Prueba más tarde.");
  if (!res.ok) throw new ErrorBusqueda(`Google respondió con un error (${res.status}). Prueba otra vez.`);

  const datos = (await res.json()) as { places?: Lugar[] };
  return (datos.places ?? []).map((p) => {
    let web: string | null = null;
    let soloRedes = false;
    try {
      const u = new URL(p.websiteUri ?? "");
      if (/^https?:$/.test(u.protocol)) {
        if (REDES.test(claveWeb(u.href))) soloRedes = true;
        else web = `${u.origin}/`;
      }
    } catch {
      /* sin web */
    }
    return {
      id: p.id,
      nombre: p.displayName?.text ?? "Sin nombre",
      direccion: p.formattedAddress ?? null,
      web,
      soloRedes,
      estrellas: p.rating ?? null,
      resenas: p.userRatingCount ?? null,
      telefono: p.nationalPhoneNumber ?? null,
      maps: p.googleMapsUri?.startsWith("https://") ? p.googleMapsUri : null,
    };
  });
}
