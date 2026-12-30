// Insights: lo que ha cambiado en un competidor entre lecturas. Reglas simples y explicables sobre datos ya guardados;
// nunca se inventa nada: cada insight dice de qué dato sale.
export type Punto = { valor: number; fecha: Date };
export type Entrada = {
  precios: { producto: string; moneda: string | null; puntos: Punto[] }[];
  /** Seguidores por red, ordenados por fecha. */
  seguidores: Record<string, Punto[]>;
  /** Última y penúltima lectura de publicaciones por red (la penúltima puede faltar). */
  publicaciones: Record<string, { actual: Pub[]; fechaActual: Date; anterior?: Pub[] }>;
  valoracion: Punto[];
  resenas: Punto[];
  ahora?: Date;
};
export type Pub = { texto: string; fecha: string | null; url: string | null; meGusta: number | null; comentarios: number | null };
export type Insight = { tipo: "precio" | "seguidores" | "publicacion" | "valoracion" | "resenas" | "actividad"; gravedad: "importante" | "info"; texto: string; fecha: Date };

const NOMBRE: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", x: "X", youtube: "YouTube", linkedin: "LinkedIn" };
const n1 = (v: number, d = 1) => v.toLocaleString("es-ES", { maximumFractionDigits: d });
const eur = (v: number, m: string | null) => `${n1(v, 2)} ${m === "EUR" || !m ? "€" : m}`;
const pct = (a: number, b: number) => (a === 0 ? null : ((b - a) / a) * 100);
const signo = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
const dia = (d: Date) => d.toLocaleDateString("es-ES", { day: "numeric", month: "short" });

/** Insights ordenados: lo importante primero, y lo más reciente antes. */
export function calcularInsights(e: Entrada, ventanaDias = 30): Insight[] {
  const ahora = e.ahora ?? new Date();
  const desde = ahora.getTime() - ventanaDias * 86_400_000;
  const salida: Insight[] = [];

  for (const s of e.precios) {
    const p = s.puntos.filter((x) => Number.isFinite(x.valor));
    if (p.length < 2) continue;
    const [a, b] = [p.at(-2)!, p.at(-1)!];
    if (a.valor === b.valor || b.fecha.getTime() < desde) continue;
    const c = pct(a.valor, b.valor);
    salida.push({ tipo: "precio", gravedad: "importante", fecha: b.fecha, texto: `${s.producto}: ${b.valor > a.valor ? "subió" : "bajó"} de ${eur(a.valor, s.moneda)} a ${eur(b.valor, s.moneda)}${c != null ? ` (${signo(c)}${n1(Math.abs(c))} %)` : ""}` });
  }

  for (const [red, pts] of Object.entries(e.seguidores)) {
    if (pts.length < 2) continue;
    const [a, b] = [pts.at(-2)!, pts.at(-1)!];
    const d = b.valor - a.valor, c = pct(a.valor, b.valor);
    if (d === 0 || b.fecha.getTime() < desde) continue;
    if (Math.abs(d) < 10 && Math.abs(c ?? 0) < 1) continue; // ruido
    const grande = Math.abs(c ?? 0) >= 5;
    salida.push({ tipo: "seguidores", gravedad: grande ? "importante" : "info", fecha: b.fecha, texto: `${NOMBRE[red] ?? red}: ${signo(d)}${n1(Math.abs(d), 0)} seguidores${c != null ? ` (${signo(c)}${n1(Math.abs(c))} %)` : ""} desde el ${dia(a.fecha)}; ahora ${n1(b.valor, 0)}` });
  }

  for (const [red, p] of Object.entries(e.publicaciones)) {
    const vistas = new Set((p.anterior ?? []).map((x) => x.url ?? x.texto));
    const nuevas = p.anterior ? p.actual.filter((x) => !vistas.has(x.url ?? x.texto)) : [];
    for (const x of nuevas.slice(0, 3)) salida.push({ tipo: "publicacion", gravedad: "info", fecha: x.fecha ? new Date(x.fecha) : p.fechaActual, texto: `Nueva publicación en ${NOMBRE[red] ?? red}: «${x.texto.replace(/\s+/g, " ").slice(0, 120) || "(sin texto)"}»${x.meGusta != null ? ` · ${n1(x.meGusta, 0)} me gusta` : ""}` });
    const recientes = p.actual.filter((x) => x.fecha && new Date(x.fecha).getTime() >= ahora.getTime() - 14 * 86_400_000);
    if (p.actual.length >= 3 && recientes.length === 0) salida.push({ tipo: "actividad", gravedad: "info", fecha: p.fechaActual, texto: `${NOMBRE[red] ?? red}: sin publicaciones en las últimas 2 semanas` });
    else if (recientes.length >= 4) salida.push({ tipo: "actividad", gravedad: "info", fecha: p.fechaActual, texto: `${NOMBRE[red] ?? red}: muy activo, ${recientes.length} publicaciones en las últimas 2 semanas` });
  }

  const nota = e.valoracion;
  if (nota.length >= 2) {
    const [a, b] = [nota.at(-2)!, nota.at(-1)!];
    if (Math.abs(b.valor - a.valor) >= 0.1 && b.fecha.getTime() >= desde) salida.push({ tipo: "valoracion", gravedad: "importante", fecha: b.fecha, texto: `La nota en Google ${b.valor > a.valor ? "subió" : "bajó"} de ${n1(a.valor)} a ${n1(b.valor)}` });
  }
  if (e.resenas.length >= 2) {
    const [a, b] = [e.resenas.at(-2)!, e.resenas.at(-1)!];
    if (b.valor - a.valor >= 5 && b.fecha.getTime() >= desde) salida.push({ tipo: "resenas", gravedad: "info", fecha: b.fecha, texto: `${n1(b.valor - a.valor, 0)} reseñas nuevas en Google desde el ${dia(a.fecha)} (ya son ${n1(b.valor, 0)})` });
  }

  return salida.sort((a, b) => (a.gravedad === b.gravedad ? b.fecha.getTime() - a.fecha.getTime() : a.gravedad === "importante" ? -1 : 1));
}
