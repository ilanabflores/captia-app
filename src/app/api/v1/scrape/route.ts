import { ACTORS } from "../../../../../worker/actors";
import { cuerpo, endpoint, fallo, respuesta } from "@/lib/api";
import { contextoMemoria, validarEntrada } from "@/lib/plataforma";

export const maxDuration = 60;

// Estilo Firecrawl: POST {url, formatos?:["markdown","html","links","contacto"], soloPrincipal?} → contenido al instante
export const POST = endpoint(async (_org, req) => {
  const { actor, input } = validarEntrada("web-scraper", await cuerpo(req));
  const { ctx, items } = contextoMemoria(input, 1);
  try {
    await actor.run(ctx);
  } catch (e) {
    return fallo((e as Error).message, 502);
  }
  return respuesta({ success: true, data: items[0] });
});
