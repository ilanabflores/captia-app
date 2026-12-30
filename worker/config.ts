// Configuración del worker. Todo se puede cambiar con variables de entorno.
export const cfg = {
  // Identifica tu scraper ante las webs y da un contacto real (buena práctica y requisito de cortesía).
  userAgent:
    process.env.SCRAPER_UA ?? "CaptiaBot/0.1 (+https://tudominio.com/bot; contacto@tudominio.com)",
  // Mínimo de espera entre dos peticiones al mismo dominio.
  retardoMs: Number(process.env.SCRAPER_RETARDO_MS ?? 5000),
  timeoutMs: Number(process.env.SCRAPER_TIMEOUT_MS ?? 20000),
  maxBytes: 3_000_000,
  maxPorCiclo: Number(process.env.SCRAPER_MAX_POR_CICLO ?? 50),
  // Cuántos productos se vigilan como máximo al descubrirlos desde el sitemap de un competidor
  maxProductos: Number(process.env.SCRAPER_MAX_PRODUCTOS ?? 10),
  // Avisos por email (opcional). Sin SMTP_HOST no se envía nada.
  smtp: {
    host: process.env.SMTP_HOST ?? "",
    port: Number(process.env.SMTP_PORT ?? 465),
    user: process.env.SMTP_USER ?? "",
    pass: process.env.SMTP_PASS ?? "",
    from: process.env.MAIL_FROM ?? "",
  },
  intervaloMin: Number(process.env.WORKER_INTERVALO_MIN ?? 60),
  respetarRobots: process.env.SCRAPER_IGNORAR_ROBOTS !== "1",
  // SOLO para pruebas locales automáticas. Nunca activar en producción.
  permitirPrivados: process.env.PERMITIR_HOSTS_PRIVADOS === "1",
  // Respaldo con IA cuando los selectores fallan (opcional)
  geminiKey: process.env.GEMINI_API_KEY,
  geminiModelo: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
  // Navegador (Playwright) para webs que cargan el precio con JavaScript (opcional)
  usarNavegador: process.env.SCRAPER_NAVEGADOR === "1",
};
