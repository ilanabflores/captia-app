// Redes sociales de un negocio: reconocer el perfil a partir de una URL y pedir sus métricas SOLO por APIs oficiales.
// No se raspa ninguna red social (sus condiciones y su robots.txt lo prohíben): si no hay API oficial usable, el perfil
// se devuelve identificado pero sin métricas, y se dice por qué.

export type Red = "instagram" | "facebook" | "tiktok" | "x" | "youtube" | "linkedin";
export type Perfil = { red: Red; usuario: string; tipo: "usuario" | "canal-id" | "empresa" | "pagina"; url: string };

const HOSTS: [Red, RegExp][] = [
  ["instagram", /(^|\.)instagram\.com$/],
  ["facebook", /(^|\.)(facebook|fb)\.com$/],
  ["tiktok", /(^|\.)tiktok\.com$/],
  ["x", /(^|\.)(twitter|x)\.com$/],
  ["youtube", /(^|\.)(youtube\.com|youtu\.be)$/],
  ["linkedin", /(^|\.)linkedin\.com$/],
];
/** Rutas que no son un perfil (compartir, explorar…). */
const NO_PERFIL = new Set(["p", "reel", "reels", "explore", "accounts", "stories", "share", "sharer", "sharer.php", "dialog", "intent", "home", "watch", "playlist", "results", "hashtag", "tag", "tr", "login", "signup", "i", "search", "pages", "groups", "events", "photo", "photos", "video", "videos", "feed", "jobs", "in", "pub", "school", "showcase"]);

/** Interpreta una URL (o «@usuario» con la red indicada) y la deja normalizada. null si no es el perfil de una red conocida. */
export function analizarPerfil(entrada: string, redPorDefecto?: Red): Perfil | null {
  let t = entrada.trim();
  if (!t || t.length > 500) return null;
  if (/^@[\w.\-]{2,60}$/.test(t) && redPorDefecto) t = `https://${hostDe(redPorDefecto)}/${redPorDefecto === "tiktok" || redPorDefecto === "youtube" ? t : t.slice(1)}`;
  if (!/^[a-z]+:\/\//i.test(t)) t = "https://" + t;
  let u: URL;
  try { u = new URL(t); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  const red = HOSTS.find(([, re]) => re.test(host))?.[0];
  if (!red) return null;
  const partes = u.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const limpio = (s: string) => s.replace(/^@/, "");
  const valido = (s: string) => /^[\w.\-]{2,100}$/.test(s);

  if (red === "youtube") {
    if (host.endsWith("youtu.be")) return null; // enlace a un vídeo
    const [a, b] = partes;
    if (a?.startsWith("@") && valido(limpio(a))) return { red, usuario: limpio(a), tipo: "usuario", url: `https://www.youtube.com/@${limpio(a)}` };
    if (a === "channel" && /^UC[\w-]{22}$/.test(b ?? "")) return { red, usuario: b, tipo: "canal-id", url: `https://www.youtube.com/channel/${b}` };
    if ((a === "c" || a === "user") && b && valido(b)) return { red, usuario: b, tipo: "usuario", url: `https://www.youtube.com/${a}/${b}` };
    return null;
  }
  if (red === "linkedin") {
    const [a, b] = partes;
    if ((a === "company" || a === "school" || a === "showcase") && b && valido(b)) return { red, usuario: b, tipo: "empresa", url: `https://www.linkedin.com/company/${b}` };
    if (a === "in" && b && valido(b)) return { red, usuario: b, tipo: "usuario", url: `https://www.linkedin.com/in/${b}` };
    return null;
  }
  const a = partes[0];
  if (!a) return null;
  if (red === "facebook" && a === "profile.php") {
    const id = u.searchParams.get("id");
    return id && /^\d{5,25}$/.test(id) ? { red, usuario: id, tipo: "pagina", url: `https://www.facebook.com/profile.php?id=${id}` } : null;
  }
  const nombre = limpio(a);
  if (NO_PERFIL.has(nombre.toLowerCase()) || !valido(nombre)) return null;
  const base = { instagram: "https://www.instagram.com/", facebook: "https://www.facebook.com/", tiktok: "https://www.tiktok.com/@", x: "https://x.com/" }[red];
  return { red, usuario: nombre, tipo: "usuario", url: base + nombre };
}

function hostDe(r: Red) {
  return { instagram: "instagram.com", facebook: "facebook.com", tiktok: "tiktok.com", x: "x.com", youtube: "youtube.com", linkedin: "linkedin.com" }[r];
}

export type Metricas = {
  nombre: string | null;
  descripcion: string | null;
  seguidores: number | null;
  siguiendo: number | null;
  publicaciones: number | null;
  vistas: number | null;
  web: string | null;
  pais: string | null;
  creado: string | null;
  verificado: boolean | null;
};
export type Resultado = { metricas: Metricas | null; fuente: string; nota: string | null };

const vacias = (): Metricas => ({ nombre: null, descripcion: null, seguidores: null, siguiendo: null, publicaciones: null, vistas: null, web: null, pais: null, creado: null, verificado: null });
const num = (v: unknown): number | null => { const n = typeof v === "string" ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };
const txt = (v: unknown, max = 500): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const https = (v: unknown): string | null => { try { const u = new URL(String(v)); return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null; } catch { return null; } };

/** Solo en desarrollo se puede redirigir a una API simulada; en producción se ignora para que las claves no salgan a otro sitio. */
const baseUrl = (variable: string, oficial: string) => (process.env.NODE_ENV === "production" ? undefined : process.env[variable]) ?? oficial;

class ErrorRed extends Error {}

async function pedir(url: string): Promise<any> {
  let res: Response;
  try { res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) }); } catch { throw new ErrorRed("no se pudo conectar con la API"); }
  if (res.status === 403 || res.status === 401) throw new ErrorRed("la API rechazó la clave o el permiso (revisa la clave, la cuota y que la API esté activada)");
  if (res.status === 429) throw new ErrorRed("límite de la API alcanzado");
  const cuerpo = await res.json().catch(() => null);
  if (!res.ok) throw new ErrorRed(`la API respondió con error ${res.status}${cuerpo?.error?.message ? `: ${String(cuerpo.error.message).slice(0, 160)}` : ""}`);
  return cuerpo;
}

/** YouTube Data API v3 (clave gratuita, 10 000 unidades/día; cada consulta cuesta 1). */
export async function metricasYoutube(p: Perfil, clave: string): Promise<Resultado> {
  const q = new URLSearchParams({ part: "snippet,statistics", key: clave });
  if (p.tipo === "canal-id") q.set("id", p.usuario);
  else q.set("forHandle", "@" + p.usuario);
  const d = await pedir(`${baseUrl("YOUTUBE_API_BASE_URL", "https://www.googleapis.com")}/youtube/v3/channels?${q}`);
  const c = d?.items?.[0];
  if (!c) return { metricas: null, fuente: "YouTube Data API", nota: "canal no encontrado" };
  const s = c.statistics ?? {};
  return {
    fuente: "YouTube Data API", nota: s.hiddenSubscriberCount ? "el canal oculta su número de suscriptores" : null,
    metricas: { ...vacias(), nombre: txt(c.snippet?.title, 200), descripcion: txt(c.snippet?.description), seguidores: s.hiddenSubscriberCount ? null : num(s.subscriberCount), publicaciones: num(s.videoCount), vistas: num(s.viewCount), pais: txt(c.snippet?.country, 2), creado: txt(c.snippet?.publishedAt, 40) },
  };
}

/** Instagram Graph API «business_discovery»: datos públicos de cuentas profesionales (empresa/creador) de OTROS, consultados con tu cuenta profesional. */
export async function metricasInstagram(p: Perfil, token: string, idCuenta: string): Promise<Resultado> {
  if (!/^\d{5,25}$/.test(idCuenta)) throw new ErrorRed("INSTAGRAM_USER_ID no tiene un formato válido");
  const campos = `business_discovery.username(${p.usuario}){username,name,biography,website,followers_count,follows_count,media_count}`;
  const q = new URLSearchParams({ fields: campos, access_token: token });
  let d: any;
  try { d = await pedir(`${baseUrl("INSTAGRAM_API_BASE_URL", "https://graph.facebook.com/v21.0")}/${idCuenta}?${q}`); } catch (e) {
    if (e instanceof ErrorRed && /error 400/.test(e.message)) return { metricas: null, fuente: "Instagram Graph API", nota: "cuenta no encontrada o no es una cuenta profesional (solo se pueden consultar empresas y creadores)" };
    throw e;
  }
  const b = d?.business_discovery;
  if (!b) return { metricas: null, fuente: "Instagram Graph API", nota: "cuenta no encontrada o no es una cuenta profesional" };
  return { fuente: "Instagram Graph API", nota: null, metricas: { ...vacias(), nombre: txt(b.name, 200), descripcion: txt(b.biography), seguidores: num(b.followers_count), siguiendo: num(b.follows_count), publicaciones: num(b.media_count), web: https(b.website) } };
}

export const SIN_API: Record<Exclude<Red, "youtube" | "instagram">, string> = {
  facebook: "Facebook solo da métricas de páginas que administras (Graph API con permisos de la página): no hay API pública para páginas ajenas",
  tiktok: "TikTok no ofrece una API pública de métricas de cuentas ajenas",
  x: "la API de X para leer perfiles es de pago y no está integrada",
  linkedin: "LinkedIn no ofrece una API pública de páginas ajenas",
};

export type Claves = { youtube?: string; instagramToken?: string; instagramId?: string };
export const clavesDeEntorno = (): Claves => ({ youtube: process.env.YOUTUBE_API_KEY, instagramToken: process.env.INSTAGRAM_ACCESS_TOKEN, instagramId: process.env.INSTAGRAM_USER_ID });

/** Métricas de un perfil por la vía oficial que corresponda. Nunca lanza: los fallos quedan como nota. */
export async function consultarPerfil(p: Perfil, claves: Claves): Promise<Resultado> {
  try {
    if (p.red === "youtube") {
      if (!claves.youtube) return { metricas: null, fuente: "YouTube Data API", nota: "falta configurar YOUTUBE_API_KEY (clave gratuita de Google Cloud)" };
      return await metricasYoutube(p, claves.youtube);
    }
    if (p.red === "instagram") {
      if (!claves.instagramToken || !claves.instagramId) return { metricas: null, fuente: "Instagram Graph API", nota: "falta configurar INSTAGRAM_ACCESS_TOKEN e INSTAGRAM_USER_ID (cuenta profesional de Instagram vinculada a una página de Facebook)" };
      return await metricasInstagram(p, claves.instagramToken, claves.instagramId);
    }
    return { metricas: null, fuente: "ninguna", nota: SIN_API[p.red] };
  } catch (e) {
    return { metricas: null, fuente: p.red === "youtube" ? "YouTube Data API" : "Instagram Graph API", nota: e instanceof ErrorRed ? e.message : "error inesperado" };
  }
}

// ---------- Últimas publicaciones (solo APIs oficiales) ----------
export type Publicacion = { red: Red; texto: string; fecha: string | null; url: string | null; meGusta: number | null; comentarios: number | null; vistas: number | null };

const fechaIso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/** Últimos vídeos de un canal de YouTube (3 llamadas ≈ 3 unidades de cuota). */
export async function publicacionesYoutube(p: Perfil, clave: string, n = 5): Promise<Publicacion[]> {
  const api = baseUrl("YOUTUBE_API_BASE_URL", "https://www.googleapis.com");
  const q = new URLSearchParams({ part: "contentDetails", key: clave });
  if (p.tipo === "canal-id") q.set("id", p.usuario); else q.set("forHandle", "@" + p.usuario);
  const canal = await pedir(`${api}/youtube/v3/channels?${q}`);
  const subida = canal?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (typeof subida !== "string" || !/^[\w-]{10,60}$/.test(subida)) return [];
  const lista = await pedir(`${api}/youtube/v3/playlistItems?${new URLSearchParams({ part: "snippet,contentDetails", playlistId: subida, maxResults: String(Math.min(10, Math.max(1, n))), key: clave })}`);
  const items: any[] = (lista?.items ?? []).filter((i: any) => /^[\w-]{6,20}$/.test(i?.contentDetails?.videoId ?? ""));
  if (!items.length) return [];
  const ids = items.map((i) => i.contentDetails.videoId).join(",");
  const est = await pedir(`${api}/youtube/v3/videos?${new URLSearchParams({ part: "statistics", id: ids, key: clave })}`);
  const por = new Map<string, any>((est?.items ?? []).map((v: any) => [v.id, v.statistics ?? {}]));
  return items.map((i) => {
    const s = por.get(i.contentDetails.videoId) ?? {};
    return { red: "youtube" as const, texto: txt(i.snippet?.title, 300) ?? "", fecha: fechaIso(i.contentDetails?.videoPublishedAt ?? i.snippet?.publishedAt), url: `https://www.youtube.com/watch?v=${i.contentDetails.videoId}`, meGusta: num(s.likeCount), comentarios: num(s.commentCount), vistas: num(s.viewCount) };
  });
}

/** Últimas publicaciones de una cuenta profesional de Instagram (Graph API «business_discovery»). */
export async function publicacionesInstagram(p: Perfil, token: string, idCuenta: string, n = 5): Promise<Publicacion[]> {
  if (!/^\d{5,25}$/.test(idCuenta)) throw new ErrorRed("INSTAGRAM_USER_ID no tiene un formato válido");
  const campos = `business_discovery.username(${p.usuario}){media.limit(${Math.min(10, Math.max(1, Math.floor(n)))}){caption,timestamp,like_count,comments_count,permalink}}`;
  let d: any;
  try { d = await pedir(`${baseUrl("INSTAGRAM_API_BASE_URL", "https://graph.facebook.com/v21.0")}/${idCuenta}?${new URLSearchParams({ fields: campos, access_token: token })}`); } catch (e) {
    if (e instanceof ErrorRed && /error 400/.test(e.message)) return [];
    throw e;
  }
  return ((d?.business_discovery?.media?.data ?? []) as any[]).map((m) => ({ red: "instagram" as const, texto: txt(m.caption, 300) ?? "", fecha: fechaIso(m.timestamp), url: https(m.permalink), meGusta: num(m.like_count), comentarios: num(m.comments_count), vistas: null }));
}

/** Publicaciones de un perfil por la vía oficial que corresponda; [] si no hay API o clave. Nunca lanza. */
export async function consultarPublicaciones(p: Perfil, claves: Claves, n = 5): Promise<Publicacion[]> {
  try {
    if (p.red === "youtube" && claves.youtube) return await publicacionesYoutube(p, claves.youtube, n);
    if (p.red === "instagram" && claves.instagramToken && claves.instagramId) return await publicacionesInstagram(p, claves.instagramToken, claves.instagramId, n);
  } catch { /* la nota ya la da consultarPerfil */ }
  return [];
}
