// Navegador opcional (Chromium) para webs que dibujan su contenido con JavaScript.
// Se activa con SCRAPER_NAVEGADOR=1 y solo se usa si la página llega prácticamente vacía.
// Mismas reglas de cortesía que el resto: robots.txt ya se comprobó antes, se identifica como CaptiaBot
// y cada petición se valida contra la protección anti-SSRF. No lleva ninguna técnica para esquivar bloqueos.
import type { Browser } from "playwright-core";
import { validarUrlPublica } from "../src/lib/url-guard";
import { cfg } from "./config";
import { textoLimpio } from "./extract";

let navegador: Promise<Browser | null> | null = null;

async function abrir(): Promise<Browser | null> {
  try {
    const { chromium } = await import("playwright-core");
    return await chromium.launch({
      headless: true,
      executablePath: process.env.SCRAPER_CHROME_PATH || undefined,
      channel: process.env.SCRAPER_CHROME_PATH ? undefined : process.env.SCRAPER_CHROME_CANAL || "chrome",
    });
  } catch (e) {
    console.error("[worker] navegador no disponible:", (e as Error).message.split("\n")[0]);
    return null;
  }
}

/** ¿La página llegó sin contenido propio? (típico de las webs hechas con React, Wix, etc.) */
export function llegoVacia(html: string): boolean {
  return textoLimpio(html, 2000).length < 300;
}

/** HTML de la página una vez ejecutado su JavaScript, o null si no se pudo. */
export async function renderizar(url: string): Promise<string | null> {
  if (!cfg.usarNavegador) return null;
  navegador ??= abrir();
  const b = await navegador;
  if (!b) return null;
  const ctx = await b.newContext({ userAgent: cfg.userAgent, locale: "es-ES" });
  try {
    await ctx.route("**/*", async (route) => {
      const req = route.request();
      if (["image", "media", "font"].includes(req.resourceType())) return route.abort();
      try {
        await validarUrlPublica(req.url(), { permitirPrivados: cfg.permitirPrivados });
      } catch {
        return route.abort();
      }
      return route.continue();
    });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: cfg.timeoutMs });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    return await page.content();
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function cerrarNavegador() {
  const b = await navegador;
  navegador = null;
  await b?.close().catch(() => {});
}
