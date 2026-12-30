"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const BASE = "/dashboard/plataforma";
type Item = { href: string; texto: string; ico: string; exacto?: boolean };

const GRUPOS: { titulo?: string; items: Item[] }[] = [
  {
    titulo: "Seguimiento",
    items: [
      { href: "/dashboard", texto: "Empresas que sigues", ico: "◉", exacto: true },
      { href: "/dashboard/notificaciones", texto: "Notificaciones", ico: "🔔" },
      { href: `${BASE}/buscar`, texto: "Buscar una empresa", ico: "⌕" },
      { href: "/dashboard/buscar", texto: "Explorar por sector y barrio", ico: "⌖" },
    ],
  },
  {
    titulo: "Herramientas de scraping",
    items: [
      { href: `${BASE}/web-scraper`, texto: "Leer una página web", ico: "▤" },
      { href: `${BASE}/web-map`, texto: "Mapear un sitio", ico: "⁘" },
      { href: `${BASE}/web-crawler`, texto: "Rastrear un sitio entero", ico: "⌬" },
      { href: `${BASE}/enriquecer-censo`, texto: "Enriquecer locales de Madrid", ico: "✦" },
      { href: `${BASE}/censo-madrid`, texto: "Censo de locales", ico: "▦" },
      { href: `${BASE}/perfiles-redes`, texto: "Perfiles de redes", ico: "◎" },
      { href: `${BASE}/resenas`, texto: "Reseñas de Google", ico: "★" },
    ],
  },
  {
    titulo: "Automatización y API",
    items: [
      { href: BASE, texto: "Resumen de la plataforma", ico: "⌂", exacto: true },
      { href: `${BASE}/actividad`, texto: "Actividad", ico: "☰" },
      { href: `${BASE}/programaciones`, texto: "Programaciones", ico: "◷" },
      { href: `${BASE}/webhooks`, texto: "Webhooks", ico: "⇄" },
      { href: `${BASE}/tokens`, texto: "Claves de API", ico: "⚿" },
      { href: `${BASE}/api`, texto: "API y MCP", ico: "{ }" },
    ],
  },
];

const activo = (ruta: string, i: Item) =>
  i.href === "/dashboard" ? ruta === "/dashboard" || /^\/dashboard\/[0-9a-f-]{36}/i.test(ruta) : i.exacto ? ruta === i.href : ruta === i.href || ruta.startsWith(i.href + "/");

export function Lateral({ email, runs, exitosos, salir, sinVer = 0 }: { email: string; runs: number; exitosos: number; salir: () => Promise<void>; sinVer?: number }) {
  const ruta = usePathname();
  return (
    <aside className="pf-lateral">
      <Link href="/dashboard" className="pf-logo">Captia<span>.</span></Link>
      {GRUPOS.map((g, k) => (
        <div className="pf-grupo" key={k}>
          {g.titulo && <h4>{g.titulo}</h4>}
          {g.items.map((i) => (
            <Link key={i.href} href={i.href} className={`pf-enlace${activo(ruta, i) ? " activo" : ""}`}>
              <span className="ico">{i.ico}</span>{i.texto}
              {i.href === "/dashboard/notificaciones" && sinVer > 0 && <span className="chip cambio" style={{ marginLeft: "auto", marginTop: 0 }}>{sinVer > 99 ? "99+" : sinVer}</span>}
            </Link>
          ))}
        </div>
      ))}
      <div className="pf-pie">
        <div className="pf-uso">
          <b>{runs.toLocaleString("es-ES")} ejecuciones</b>
          <small>en los últimos 30 días · {exitosos.toLocaleString("es-ES")} terminadas bien</small>
          <div className="pf-barra"><i style={{ width: `${runs ? Math.round((exitosos / runs) * 100) : 0}%` }} /></div>
        </div>
        <div className="pf-usuario">
          <span className="av">{email.charAt(0).toUpperCase()}</span>
          <span className="m" title={email}>{email}</span>
          <form action={salir}><button>Salir</button></form>
        </div>
      </div>
    </aside>
  );
}

const PESTANAS: { grupo: string; items: { href: string; texto: string }[] }[] = [
  { grupo: "Descubrir", items: [{ href: `${BASE}/buscar`, texto: "Buscar" }, { href: `${BASE}/enriquecer-censo`, texto: "Madrid" }] },
  { grupo: "Extraer", items: [{ href: `${BASE}/web-scraper`, texto: "Leer" }, { href: `${BASE}/perfiles-redes`, texto: "Redes" }, { href: `${BASE}/resenas`, texto: "Reseñas" }] },
  { grupo: "Rastrear", items: [{ href: `${BASE}/web-map`, texto: "Mapa" }, { href: `${BASE}/web-crawler`, texto: "Rastreo" }] },
];

/** Pestañas de arriba, como en un playground: solo aparecen en las pantallas donde se lanza algo. */
export function Pestanas() {
  const ruta = usePathname();
  const todas = PESTANAS.flatMap((g) => g.items);
  const enPlayground = todas.some((i) => ruta === i.href || ruta.startsWith(i.href + "/")) || ruta === `${BASE}/censo-madrid`;
  if (!enPlayground) return null;
  return (
    <div className="pf-pestanas">
      {PESTANAS.map((g) => (
        <div className="grupo" key={g.grupo}>
          <small>{g.grupo}</small>
          <div className="seg">
            {g.items.map((i) => <Link key={i.href} href={i.href} className={ruta === i.href || ruta.startsWith(i.href + "/") ? "activo" : ""}>{i.texto}</Link>)}
          </div>
        </div>
      ))}
    </div>
  );
}
