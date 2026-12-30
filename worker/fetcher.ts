import robotsParser from "robots-parser";
import { validarUrlPublica } from "../src/lib/url-guard";
import { cfg } from "./config";

export type ResultadoFetch =
  | { estado: "ok"; html: string; codigo: number; urlFinal: string }
  | { estado: "bloqueado" | "robots" | "error"; motivo: string; codigo?: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ultimaPeticion = new Map<string, number>();
const robotsCache = new Map<string, { rp: ReturnType<typeof robotsParser> | null; error: boolean; t: number }>();

/** Espera para no pedir al mismo dominio más rápido que el retardo configurado. */
async function esperarTurno(host: string) {
  const proximo = (ultimaPeticion.get(host) ?? 0) + cfg.retardoMs;
  const espera = Math.max(0, proximo - Date.now());
  ultimaPeticion.set(host, Date.now() + espera);
  if (espera) await sleep(espera);
}

async function peticion(url: string, init: RequestInit = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      redirect: "manual",
      signal: ctrl.signal,
      headers: {
        "User-Agent": cfg.userAgent,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "es-ES,es;q=0.9",
      },
    });
  } finally {
    clearTimeout(t);
  }
}

async function robotsPara(origen: string) {
  const c = robotsCache.get(origen);
  if (c && Date.now() - c.t < 6 * 3600_000) return c;
  let entrada: { rp: ReturnType<typeof robotsParser> | null; error: boolean; t: number };
  try {
    // robots.txt suele redirigir (http→https, dominio→www): se sigue, validando cada salto (RFC 9309: hasta 5)
    let destino = `${origen}/robots.txt`;
    let res: Response | null = null;
    for (let salto = 0; salto <= 5; salto++) {
      await esperarTurno(new URL(destino).host);
      res = await peticion(destino);
      const siguiente = res.headers.get("location");
      if (res.status < 300 || res.status >= 400 || !siguiente) break;
      destino = await validarUrlPublica(new URL(siguiente, destino).toString(), { permitirPrivados: cfg.permitirPrivados });
      res = null;
    }
    if (!res) throw new Error("Demasiadas redirecciones en robots.txt");
    if (res.status === 200) {
      entrada = { rp: robotsParser(`${origen}/robots.txt`, await res.text()), error: false, t: Date.now() };
    } else if (res.status >= 400 && res.status < 500) {
      entrada = { rp: null, error: false, t: Date.now() }; // sin robots.txt: permitido
    } else {
      entrada = { rp: null, error: true, t: Date.now() };
    }
  } catch {
    entrada = { rp: null, error: true, t: Date.now() };
  }
  robotsCache.set(origen, entrada);
  return entrada;
}

export function hayBloqueo(html: string): boolean {
  return html.length < 40_000 && PATRONES_BLOQUEO.test(html.slice(0, 20_000));
}

/** Sitemaps que la web declara en su robots.txt (línea «Sitemap:»). Vacío si no hay robots.txt. */
export async function sitemapsDeclarados(origen: string): Promise<string[]> {
  const r = await robotsPara(origen);
  return r.rp?.getSitemaps() ?? [];
}

const PATRONES_BLOQUEO =
  /captcha|robot check|are you a human|unusual traffic|verify you are human|access denied|acceso denegado|px-captcha|cf-chl|attention required|pardon our interruption|introduce los caracteres|confirma que no eres un robot/i;

/**
 * Descarga una página de forma educada:
 * valida la URL (anti-SSRF), respeta robots.txt, espacia las peticiones,
 * sigue pocas redirecciones validándolas y detecta bloqueos SIN intentar esquivarlos.
 */
export async function fetchPagina(urlEntrada: string): Promise<ResultadoFetch> {
  let url: string;
  try {
    url = await validarUrlPublica(urlEntrada, { permitirPrivados: cfg.permitirPrivados });
  } catch (e) {
    return { estado: "error", motivo: (e as Error).message };
  }

  try {
    for (let salto = 0; salto < 4; salto++) {
      const u = new URL(url);
      if (cfg.respetarRobots) {
        const r = await robotsPara(u.origin);
        if (r.error) return { estado: "robots", motivo: "No se pudo comprobar robots.txt; por cortesía no se descarga" };
        if (r.rp && r.rp.isAllowed(url, cfg.userAgent) === false) {
          return { estado: "robots", motivo: "robots.txt no permite descargar esta página" };
        }
      }
      await esperarTurno(u.host);
      const res = await peticion(url);

      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        url = await validarUrlPublica(new URL(res.headers.get("location")!, url).toString(), {
          permitirPrivados: cfg.permitirPrivados,
        });
        continue;
      }
      if (res.status === 403 || res.status === 429 || res.status === 503) {
        return { estado: "bloqueado", motivo: `La web respondió ${res.status} (bloqueo o límite de uso)`, codigo: res.status };
      }
      if (res.status >= 400) return { estado: "error", motivo: `HTTP ${res.status}`, codigo: res.status };

      const tipo = res.headers.get("content-type") ?? "";
      if (!/html|xml/i.test(tipo)) return { estado: "error", motivo: `Contenido no HTML (${tipo})`, codigo: res.status };
      const buf = await res.arrayBuffer();
      if (buf.byteLength > cfg.maxBytes) return { estado: "error", motivo: "Página demasiado grande" };
      const html = new TextDecoder("utf-8").decode(buf);
      if (hayBloqueo(html)) {
        return { estado: "bloqueado", motivo: "La web muestra una verificación anti-bots", codigo: res.status };
      }
      return { estado: "ok", html, codigo: res.status, urlFinal: url };
    }
    return { estado: "error", motivo: "Demasiadas redirecciones" };
  } catch (e) {
    return { estado: "error", motivo: (e as Error).name === "AbortError" ? "Tiempo de espera agotado" : (e as Error).message };
  }
}
