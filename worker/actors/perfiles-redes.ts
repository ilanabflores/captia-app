import { z } from "zod";
import { analizarPerfil, clavesDeEntorno, consultarPerfil, type Perfil } from "../../src/lib/redes";
import type { Actor } from "./tipos";

export const esquemaPerfiles = z.object({
  urls: z.array(z.string().min(2).max(500)).min(1).max(500),
  metricas: z.boolean().default(true),
});
type Entrada = z.infer<typeof esquemaPerfiles>;

export const perfilesRedes: Actor<Entrada> = {
  slug: "perfiles-redes",
  nombre: "Perfiles de redes sociales",
  descripcion:
    "Identifica perfiles de Instagram, Facebook, TikTok, X, YouTube y LinkedIn a partir de sus URLs y, donde existe API oficial, añade seguidores y publicaciones (YouTube, y cuentas profesionales de Instagram). No raspa ninguna red social.",
  categoria: "redes",
  esquema: esquemaPerfiles,
  campos: [
    { nombre: "urls", etiqueta: "Perfiles (URLs)", tipo: "lista", obligatorio: true, ayuda: "Una por línea. Puedes pegar los enlaces que devuelve el Actor «Enriquecer locales de Madrid»." },
    { nombre: "metricas", etiqueta: "Pedir métricas a las APIs oficiales", tipo: "casilla", defecto: true, ayuda: "Necesita YOUTUBE_API_KEY y/o INSTAGRAM_ACCESS_TOKEN + INSTAGRAM_USER_ID en el servidor. Facebook, TikTok, X y LinkedIn no tienen API pública para cuentas ajenas." },
  ],
  ejemplo: { urls: ["https://www.instagram.com/hotel_mediodia", "https://www.youtube.com/@Google"], metricas: true },
  async run(ctx) {
    const { urls, metricas } = ctx.input;
    const claves = clavesDeEntorno();
    const vistos = new Set<string>();
    let invalidas = 0, conMetricas = 0;
    for (const [i, original] of urls.entries()) {
      if (await ctx.abortado()) return void (await ctx.log("Run abortado"));
      const p: Perfil | null = analizarPerfil(original);
      if (!p) { invalidas++; await ctx.push({ entrada: original, estado: "no reconocido", motivo: "no es la URL de un perfil de Instagram, Facebook, TikTok, X, YouTube o LinkedIn" }); continue; }
      const clave = `${p.red}:${p.usuario.toLowerCase()}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      const r = metricas ? await consultarPerfil(p, claves) : null;
      if (r?.metricas) conMetricas++;
      await ctx.push({ entrada: original, estado: "ok", red: p.red, usuario: p.usuario, url: p.url, ...(r ? { fuente: r.fuente, nota: r.nota, ...(r.metricas ?? {}) } : {}) });
      if ((i + 1) % 25 === 0) await ctx.log(`${i + 1}/${urls.length} perfiles`);
    }
    await ctx.log(`Perfiles: ${vistos.size} únicos · con métricas ${conMetricas} · no reconocidos ${invalidas}`);
  },
};
