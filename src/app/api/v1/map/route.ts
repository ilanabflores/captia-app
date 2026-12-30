import { cuerpo, endpoint, fallo, respuesta } from "@/lib/api";
import { mapearSitio } from "../../../../../worker/actors/web-map";
import { validarEntrada } from "@/lib/plataforma";

export const maxDuration = 60;

// Estilo Firecrawl: POST {url, limite?} → {links:[…]} leyendo sitemaps y portada
export const POST = endpoint(async (_org, req) => {
  const { input } = validarEntrada("web-map", await cuerpo(req));
  try {
    const links = await mapearSitio(input.url as string, input.limite as number);
    return respuesta({ success: true, links });
  } catch (e) {
    return fallo((e as Error).message, 502);
  }
});
