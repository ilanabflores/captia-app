/** Especificación OpenAPI 3.1 de la API pública de Captia (/api/v1). Se sirve en /api/v1/openapi.json. */
type Op = { m: "get" | "post" | "patch" | "delete"; p: string; r: string; d: string; body?: string };

const OPS: Op[] = [
  { m: "get", p: "/empresas", r: "Buscar empresas de Madrid", d: "Parámetros: q (obligatorio, 2-80), max (1-300). Devuelve marcas con web, teléfonos, redes y locales." },
  { m: "post", p: "/scrape", r: "Leer una página web (al instante)", d: "Devuelve markdown, html, links o contacto. Respeta robots.txt; los sitios que bloquean se devuelven como error.", body: "{\"url\":\"https://example.com\",\"formatos\":[\"markdown\",\"links\"]}" },
  { m: "post", p: "/map", r: "Mapear las URLs de un sitio", d: "Lee sitemaps y enlaces de la portada.", body: "{\"url\":\"https://example.com\",\"limite\":100}" },
  { m: "post", p: "/crawl", r: "Lanzar un rastreo de sitio completo", d: "Devuelve un id; consulta el avance con GET /crawl/{id}.", body: "{\"url\":\"https://example.com\",\"limite\":10,\"profundidad\":1}" },
  { m: "get", p: "/crawl/{id}", r: "Estado y páginas de un rastreo", d: "" },
  { m: "get", p: "/actors", r: "Listar actores", d: "Cada actor con su esquema de entrada y un ejemplo." },
  { m: "post", p: "/actors/{slug}/runs", r: "Lanzar un actor en segundo plano", d: "Devuelve el run (201). La entrada depende del actor.", body: "{}" },
  { m: "get", p: "/actors/{slug}/runs", r: "Últimos runs de un actor", d: "" },
  { m: "get", p: "/runs/{id}", r: "Estado de un run", d: "" },
  { m: "post", p: "/runs/{id}/abort", r: "Parar un run", d: "" },
  { m: "get", p: "/datasets/{id}/items", r: "Resultados de un dataset", d: "Paginación con offset y limit." },
  { m: "post", p: "/resenas", r: "Reseñas de Google en vivo", d: "Requiere GOOGLE_PLACES_API_KEY en el servidor. No se almacenan.", body: "{\"consulta\":\"Hola Coffee Madrid\",\"max\":3}" },
  { m: "get", p: "/censo", r: "Resumen del censo de locales de Madrid (o ?q= actividades)", d: "" },
  { m: "get", p: "/schedules", r: "Listar programaciones", d: "" },
  { m: "post", p: "/schedules", r: "Crear una programación", d: "" },
  { m: "patch", p: "/schedules/{id}", r: "Activar o pausar una programación", d: "" },
  { m: "delete", p: "/schedules/{id}", r: "Borrar una programación", d: "" },
  { m: "get", p: "/webhooks", r: "Listar webhooks", d: "" },
  { m: "post", p: "/webhooks", r: "Crear un webhook firmado", d: "" },
  { m: "get", p: "/webhooks/{id}", r: "Ver un webhook", d: "" },
  { m: "delete", p: "/webhooks/{id}", r: "Borrar un webhook", d: "" },
  { m: "post", p: "/webhooks/{id}/test", r: "Enviar un evento de prueba", d: "" },
];

export function especificacion(servidor: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const o of OPS) {
    const parametros = [...o.p.matchAll(/\{(\w+)\}/g)].map((x) => ({ name: x[1], in: "path", required: true, schema: { type: "string" } }));
    (paths[o.p] ??= {})[o.m] = {
      summary: o.r,
      description: o.d || undefined,
      parameters: parametros.length ? parametros : undefined,
      requestBody: o.body ? { content: { "application/json": { schema: { type: "object" }, example: JSON.parse(o.body) } } } : undefined,
      responses: { "200": { description: "OK: {success:true, data:…}" }, "401": { description: "Token ausente o no válido" }, "429": { description: "Demasiadas peticiones" } },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Captia API", version: "1.0.0", description: "Scraping respetuoso (robots.txt, sin esquivar bloqueos), datos abiertos de Madrid y APIs oficiales de redes y reseñas. Autenticación: «Authorization: Bearer cap_…» (créalo en Claves de API). Límite: 120 peticiones por minuto. También hay un servidor MCP en POST /api/mcp." },
    servers: [{ url: `${servidor}/api/v1` }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "cap_…" } } },
    paths,
  };
}
