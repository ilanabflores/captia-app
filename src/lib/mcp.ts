import { ACTORS } from "../../worker/actors";
import { buscarEmpresas } from "@/lib/empresas";
import { withOrg } from "@/lib/db";
import { ErrorPlataforma, contextoMemoria, crearRun, leerItems, leerRun, validarEntrada } from "@/lib/plataforma";
import { ErrorBusqueda } from "@/lib/places";
import { limitar } from "@/lib/rate-limit";
import { ATRIBUCION_GOOGLE, buscarConResenas } from "@/lib/resenas";

/**
 * Servidor MCP propio de Captia (transporte «Streamable HTTP», respuestas JSON).
 * Cada herramienta usa las mismas funciones que la API /api/v1 y la interfaz, con el token de la organización.
 */
export const VERSION_PROTOCOLO = "2025-03-26";
const MAX_TEXTO = 24_000;

type Herramienta = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  ejecutar: (org: string, args: Record<string, unknown>) => Promise<unknown>;
};

const texto = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const entero = (v: unknown, def: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(Number(v)) || def));

async function esperarRun(org: string, id: string, ms: number) {
  const limite = Date.now() + ms;
  for (;;) {
    const r = await leerRun(org, id);
    if (!r || ["SUCCEEDED", "FAILED", "ABORTED"].includes(r.estado) || Date.now() > limite) return r;
    await new Promise((res) => setTimeout(res, 1500));
  }
}

export const HERRAMIENTAS: Herramienta[] = [
  {
    name: "buscar_empresas",
    description: "Busca una empresa por nombre entre los locales abiertos de Madrid (censo oficial + OpenStreetMap). Devuelve marcas con web, teléfonos, redes conocidas y número de locales.",
    inputSchema: { type: "object", properties: { q: { type: "string", description: "Nombre de la empresa, p. ej. «zara»" }, max: { type: "integer", description: "Máximo de locales a examinar (1-300)", default: 80 } }, required: ["q"] },
    async ejecutar(_org, a) {
      const q = texto(a.q, 80).trim();
      if (q.length < 2) throw new ErrorPlataforma("Indica «q» con al menos 2 caracteres.");
      const r = await buscarEmpresas(q, entero(a.max, 80, 1, 300));
      return {
        totalLocales: r.total,
        recortado: r.recortado,
        marcas: r.marcas.map((m) => ({ nombre: m.nombre, web: m.web, actividad: m.actividad, telefonos: m.telefonos, redes: m.redes, locales: m.locales.length, direcciones: m.locales.slice(0, 5).map((l) => l.direccion) })),
        fuentes: "Ayuntamiento de Madrid (CC BY 4.0) y OpenStreetMap (ODbL)",
      };
    },
  },
  {
    name: "leer_web",
    description: "Lee una página web y devuelve su contenido (markdown, links, datos de contacto). Respeta robots.txt y no esquiva bloqueos: si el sitio bloquea a programas automáticos, lo dice.",
    inputSchema: { type: "object", properties: { url: { type: "string" }, formatos: { type: "array", items: { type: "string", enum: ["markdown", "html", "links", "contacto"] } }, soloPrincipal: { type: "boolean" } }, required: ["url"] },
    async ejecutar(_org, a) {
      const { actor, input } = validarEntrada("web-scraper", a);
      const { ctx, items } = contextoMemoria(input, 1);
      await actor.run(ctx);
      return items[0] ?? null;
    },
  },
  {
    name: "mapear_sitio",
    description: "Lista las URLs de un sitio web leyendo sus sitemaps y los enlaces de la portada (rápido, no descarga cada página).",
    inputSchema: { type: "object", properties: { url: { type: "string" }, limite: { type: "integer", default: 100 } }, required: ["url"] },
    async ejecutar(_org, a) {
      const { actor, input } = validarEntrada("web-map", a);
      const { ctx, items } = contextoMemoria(input, 2000);
      await actor.run(ctx);
      return { total: items.length, urls: items.slice(0, 500) };
    },
  },
  {
    name: "listar_actores",
    description: "Lista los actores disponibles (scraper, crawler, mapa, censo, enriquecimiento, perfiles de redes) con su entrada de ejemplo.",
    inputSchema: { type: "object", properties: {} },
    async ejecutar() {
      return Object.values(ACTORS).map((a) => ({ slug: a.slug, nombre: a.nombre, descripcion: a.descripcion, ejemplo: a.ejemplo }));
    },
  },
  {
    name: "lanzar_actor",
    description: "Lanza un actor en segundo plano (p. ej. web-crawler, perfiles-redes, enriquecer-censo). Devuelve el id del run; con «esperarSegundos» espera su resultado. Consúltalo después con estado_run y resultados_run.",
    inputSchema: { type: "object", properties: { actor: { type: "string" }, entrada: { type: "object", description: "Entrada del actor (mira listar_actores)" }, esperarSegundos: { type: "integer", description: "0-45, por defecto 0", default: 0 } }, required: ["actor"] },
    async ejecutar(org, a) {
      const run = await crearRun(org, texto(a.actor, 60), a.entrada ?? {}, "api");
      const espera = entero(a.esperarSegundos, 0, 0, 45);
      if (!espera) return { id: run.id, estado: run.estado };
      const fin = await esperarRun(org, run.id, espera * 1000);
      return { id: run.id, estado: fin?.estado ?? run.estado, stats: fin?.stats, error: fin?.error ?? null };
    },
  },
  {
    name: "estado_run",
    description: "Estado de un run: QUEUED, RUNNING, SUCCEEDED, FAILED, ABORTED… con sus estadísticas y error.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    async ejecutar(org, a) {
      const id = texto(a.id, 40);
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErrorPlataforma("«id» no es válido.");
      const r = await leerRun(org, id);
      if (!r) throw new ErrorPlataforma("Run no encontrado.", 404);
      return { id: r.id, actor: r.actor, estado: r.estado, stats: r.stats, error: r.error, datasetId: r.dataset_id, inicio: r.inicio, fin: r.fin };
    },
  },
  {
    name: "resultados_run",
    description: "Resultados (items) de un run terminado, paginados.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, desde: { type: "integer", default: 0 }, limite: { type: "integer", default: 20 } }, required: ["id"] },
    async ejecutar(org, a) {
      const id = texto(a.id, 40);
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErrorPlataforma("«id» no es válido.");
      const r = await leerRun(org, id);
      if (!r) throw new ErrorPlataforma("Run no encontrado.", 404);
      if (!r.dataset_id) return { total: 0, items: [] };
      return leerItems(org, r.dataset_id, entero(a.desde, 0, 0, 1e9), entero(a.limite, 20, 1, 100));
    },
  },
  {
    name: "listar_competidores",
    description: "Lista los competidores que vigila la organización (nombre, web, fecha de alta).",
    inputSchema: { type: "object", properties: {} },
    async ejecutar(org) {
      return withOrg(org, async (c) => (await c.query("SELECT id, nombre, web, creado_en FROM saas_competidores ORDER BY nombre LIMIT 200")).rows);
    },
  },
  {
    name: "consultar_resenas",
    description: "Valoración y hasta 5 reseñas por lugar, en vivo con Google Places (no se almacenan: lo prohíben las condiciones de Google). Requiere GOOGLE_PLACES_API_KEY en el servidor.",
    inputSchema: { type: "object", properties: { consulta: { type: "string", description: "Nombre del negocio, p. ej. «Hola Coffee Madrid»" }, max: { type: "integer", default: 3 } }, required: ["consulta"] },
    async ejecutar(org, a) {
      const clave = process.env.GOOGLE_PLACES_API_KEY;
      if (!clave) throw new ErrorPlataforma("Falta configurar GOOGLE_PLACES_API_KEY en el servidor.", 503);
      if (!limitar(`places:${org}`, 30, 60 * 60 * 1000)) throw new ErrorPlataforma("Demasiadas consultas a Google en la última hora.", 429);
      try {
        return { atribucion: ATRIBUCION_GOOGLE, lugares: await buscarConResenas(texto(a.consulta, 120), clave, entero(a.max, 3, 1, 10)) };
      } catch (e) {
        if (e instanceof ErrorBusqueda) throw new ErrorPlataforma(e.message, 502);
        throw e;
      }
    },
  },
];

type Peticion = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, any> };
const ok = (id: Peticion["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const err = (id: Peticion["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Procesa un mensaje JSON-RPC. Devuelve null para las notificaciones (sin respuesta). */
export async function manejarMensaje(org: string, m: Peticion): Promise<unknown | null> {
  if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return err(m?.id, -32600, "Petición no válida");
  const sinId = m.id === undefined;
  switch (m.method) {
    case "initialize":
      return ok(m.id, { protocolVersion: VERSION_PROTOCOLO, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "captia", version: "1.0.0" }, instructions: "Captia: busca empresas de Madrid, lee webs, vigila competidores y consulta redes y reseñas. Solo usa fuentes públicas y APIs oficiales; respeta robots.txt y no esquiva bloqueos." });
    case "ping":
      return ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: HERRAMIENTAS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const h = HERRAMIENTAS.find((t) => t.name === m.params?.name);
      if (!h) return err(m.id, -32602, `Herramienta desconocida: ${String(m.params?.name).slice(0, 60)}`);
      try {
        const args = m.params?.arguments && typeof m.params.arguments === "object" ? m.params.arguments : {};
        let salida = JSON.stringify(await h.ejecutar(org, args), null, 2);
        if (salida.length > MAX_TEXTO) salida = salida.slice(0, MAX_TEXTO) + "\n… (recortado)";
        return ok(m.id, { content: [{ type: "text", text: salida }] });
      } catch (e) {
        const msg = e instanceof ErrorPlataforma || e instanceof Error ? e.message : "Error interno";
        return ok(m.id, { isError: true, content: [{ type: "text", text: msg.slice(0, 500) }] });
      }
    }
    default:
      if (m.method.startsWith("notifications/") || sinId) return null;
      return err(m.id, -32601, "Método no soportado");
  }
}
