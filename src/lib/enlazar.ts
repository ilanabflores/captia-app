// Cruce de un local del censo con un punto de OpenStreetMap: por nombre y por distancia (funciones puras, sin base de datos).
import { normalizar } from "@/lib/censo";

export type Posicion = { lat: number; lon: number };
export type Candidato = Posicion & { nombre_n: string };

/** Distancia en metros entre dos puntos (haversine). */
export function distanciaM(a: Posicion, b: Posicion): number {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Palabras que describen el tipo de negocio o enlazan: no identifican a UN negocio, así que no cuentan al comparar nombres.
const GENERICAS = new Set(["de", "del", "la", "el", "los", "las", "y", "e", "en", "the", "bar", "cafe", "cafeteria", "restaurante", "taberna", "tienda", "peluqueria", "hotel", "hostal", "sl", "sa", "slu", "cb", "scp", "madrid", "centro", "tapas", "pizzeria", "bodega", "pub", "club", "estudio", "clinica", "gimnasio", "academia", "farmacia", "libreria", "panaderia", "pasteleria"]);

// Tipos de negocio: si los dos nombres dicen ser de tipos distintos (un «bar» y un «hostal»), no son el mismo negocio aunque compartan el resto.
const TIPOS: Record<string, string> = {
  hotel: "alojamiento", hostal: "alojamiento", hostel: "alojamiento", pension: "alojamiento", apartamentos: "alojamiento",
  bar: "comida", cafe: "comida", cafeteria: "comida", restaurante: "comida", taberna: "comida", tapas: "comida", pizzeria: "comida", bodega: "comida", pub: "comida", cerveceria: "comida", meson: "comida", asador: "comida",
  peluqueria: "belleza", barberia: "belleza", estetica: "belleza",
  clinica: "salud", farmacia: "salud", dental: "salud",
  gimnasio: "ocio", club: "ocio", academia: "ocio", estudio: "ocio",
  tienda: "comercio", libreria: "comercio", panaderia: "comercio", pasteleria: "comercio",
};
for (const t of Object.keys(TIPOS)) GENERICAS.add(t);

const fichas = (t: string) => normalizar(t).replace(/[^a-z0-9ñ ]+/g, " ").split(" ").filter(Boolean);
const distintivas = (t: string) => fichas(t).filter((x) => !GENERICAS.has(x));

function trigramas(t: string): Set<string> {
  const s = ` ${fichas(t).join(" ")} `;
  const r = new Set<string>();
  for (let i = 0; i < s.length - 2; i++) r.add(s.slice(i, i + 3));
  return r;
}

/** Parecido entre dos nombres, de 0 a 1: el mayor de (coincidencia de palabras distintivas, trigramas). */
export function similitud(a: string, b: string): number {
  const fa = fichas(a), fb = fichas(b);
  if (!fa.length || !fb.length) return 0;
  if (fa.join(" ") === fb.join(" ")) return 1;
  const da = distintivas(a), db = distintivas(b);
  let palabras = 0;
  if (da.length && db.length) {
    const sb = new Set(db);
    const comunes = da.filter((x) => sb.has(x)).length;
    // «cobertura»: qué parte de las palabras del nombre MÁS CORTO está en el otro. Pesa menos que el jaccard para que
    // «Zara» y «Zara Home» (marcas distintas) NO se confundan, pero «Mesón Casa Pepe» y «Casa Pepe» sí.
    const cobertura = comunes / Math.min(da.length, db.length);
    const jaccard = comunes / new Set([...da, ...db]).size;
    palabras = Math.min(0.95, 0.7 * jaccard + 0.3 * cobertura);
  }
  const ta = trigramas(a), tb = trigramas(b);
  let inter = 0;
  for (const x of ta) if (tb.has(x)) inter++;
  const dice = (2 * inter) / (ta.size + tb.size);
  const s = Math.max(palabras, dice * 0.95);
  return tiposEnConflicto(fa, fb) ? s * 0.5 : s;
}

function tiposEnConflicto(fa: string[], fb: string[]): boolean {
  const gruposA = new Set(fa.map((x) => TIPOS[x]).filter(Boolean));
  const gruposB = new Set(fb.map((x) => TIPOS[x]).filter(Boolean));
  if (!gruposA.size || !gruposB.size) return false; // si uno no dice de qué tipo es, no se puede acusar
  return ![...gruposA].some((g) => gruposB.has(g));
}

export type Coincidencia<T> = { candidato: T; distancia: number; similitud: number; confianza: "alta" | "media" };

/**
 * Elige el mejor candidato para un local, o null si no hay uno fiable.
 * Reglas: nombre muy parecido y cerca (≤ 75 m), o nombre IDÉNTICO y algo más lejos (≤ 200 m, p. ej. el censo
 * localiza el portal del edificio y OSM el punto del negocio). Nunca se acepta por cercanía sola.
 */
export function mejorCoincidencia<T extends Candidato>(rotulo: string, pos: Posicion, candidatos: T[]): Coincidencia<T> | null {
  let mejor: (Coincidencia<T> & { puntos: number }) | null = null;
  for (const c of candidatos) {
    const d = distanciaM(pos, c);
    if (d > 200) continue;
    const s = similitud(rotulo, c.nombre_n);
    const vale = (s >= 0.7 && d <= 75) || (s === 1 && d <= 200); // más lejos solo vale el nombre idéntico
    if (!vale) continue;
    const puntos = s - d / 400;
    if (!mejor || puntos > mejor.puntos) mejor = { candidato: c, distancia: Math.round(d), similitud: Math.round(s * 100) / 100, confianza: s >= 0.8 && d <= 50 ? "alta" : "media", puntos };
  }
  return mejor && { candidato: mejor.candidato, distancia: mejor.distancia, similitud: mejor.similitud, confianza: mejor.confianza };
}
