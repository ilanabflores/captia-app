import type { Fuente, Precio } from "@/lib/datos";

const ZONA = "Europe/Madrid";

export function fecha(d: Date) {
  return d.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: ZONA });
}

export function precio(valor: number, moneda: string | null) {
  if (moneda && /^[A-Z]{3}$/.test(moneda)) {
    try {
      return new Intl.NumberFormat(moneda === "CLP" ? "es-CL" : "es-ES", { style: "currency", currency: moneda }).format(valor);
    } catch {
      /* código de moneda desconocido */
    }
  }
  return valor.toLocaleString("es-ES", { maximumFractionDigits: 2 });
}

export function Variacion({ puntos }: { puntos: Precio[] }) {
  const ahora = puntos.at(-1), antes = puntos.at(-2);
  if (!ahora || !antes || antes.valor === 0 || ahora.moneda !== antes.moneda) return null;
  const pct = ((ahora.valor - antes.valor) / antes.valor) * 100;
  if (pct === 0) return <span className="variacion igual">sin cambios</span>;
  return (
    <span className={`variacion ${pct > 0 ? "sube" : "baja"}`}>
      {pct > 0 ? "▲ +" : "▼ −"}
      {Math.abs(pct).toLocaleString("es-ES", { maximumFractionDigits: 1 })} %
    </span>
  );
}

const ESTADOS: Record<string, string> = { ok: "OK", bloqueado: "Bloqueado", robots: "Robots", error: "Error" };

export function Estado({ fuente }: { fuente: Fuente }) {
  const e = fuente.ultimo_estado;
  if (!e) return <span className="estado pendiente">Pendiente</span>;
  if (e === "ok" && fuente.ultimo_error) return <span className="estado aviso">OK, con aviso</span>;
  return <span className={`estado ${e in ESTADOS ? e : "error"}`}>{ESTADOS[e] ?? e}</span>;
}

export const NOMBRES_REDES: Record<string, string> = {
  google: "Google Maps", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", tiktok: "TikTok", x: "X", youtube: "YouTube",
};

export function Redes({ redes, enlaces }: { redes: Record<string, string>; enlaces: boolean }) {
  const lista = Object.entries(redes);
  if (!lista.length) return <span className="tenue">—</span>;
  return (
    <span className="redes">
      {lista.map(([red, url]) =>
        enlaces ? (
          <a key={red} className="chip" href={url} target="_blank" rel="noopener noreferrer">{NOMBRES_REDES[red] ?? red}</a>
        ) : (
          <span key={red} className="chip">{NOMBRES_REDES[red] ?? red}</span>
        )
      )}
    </span>
  );
}

/** Gráfico de línea en SVG, sin librerías. El eje X es proporcional al tiempo. */
export function Grafico({ puntos }: { puntos: Precio[] }) {
  const W = 640, H = 180, IZQ = 12, DER = 12, ARR = 28, ABA = 28;
  const valores = puntos.map((p) => p.valor);
  const min = Math.min(...valores), max = Math.max(...valores);
  const t0 = puntos[0].fecha.getTime(), t1 = puntos.at(-1)!.fecha.getTime();
  const x = (p: Precio) => (t1 === t0 ? W / 2 : IZQ + ((p.fecha.getTime() - t0) / (t1 - t0)) * (W - IZQ - DER));
  const y = (p: Precio) => (max === min ? H / 2 : ARR + ((max - p.valor) / (max - min)) * (H - ARR - ABA));
  const ultimo = puntos.at(-1)!;
  return (
    <svg className="grafico" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Historial de precios: ${puntos.length} lecturas`}>
      <line x1={IZQ} x2={W - DER} y1={H - ABA + 8} y2={H - ABA + 8} stroke="#e4e2da" />
      {puntos.length > 1 && (
        <polyline fill="none" stroke="#6657e8" strokeWidth="2" strokeLinejoin="round" points={puntos.map((p) => `${x(p)},${y(p)}`).join(" ")} />
      )}
      {puntos.map((p, i) => (
        <circle key={i} cx={x(p)} cy={y(p)} r="3.5" fill="#6657e8">
          <title>{`${fecha(p.fecha)}: ${precio(p.valor, p.moneda)}`}</title>
        </circle>
      ))}
      <text x={IZQ} y={14} fontSize="11" fill="#6b7280">
        {min === max ? precio(min, ultimo.moneda) : `mín. ${precio(min, ultimo.moneda)} · máx. ${precio(max, ultimo.moneda)}`}
      </text>
      <text x={IZQ} y={H - 4} fontSize="11" fill="#6b7280">{fecha(puntos[0].fecha)}</text>
      {puntos.length > 1 && (
        <text x={W - DER} y={H - 4} fontSize="11" fill="#6b7280" textAnchor="end">{fecha(ultimo.fecha)}</text>
      )}
    </svg>
  );
}

/** +34610510510 → "+34 610 51 05 10" (formato español); otros se dejan como están. */
export function telefono(t: string): string {
  const m = /^(\+(?:34|56))?(\d{9})$/.exec(t.replace(/\s/g, ""));
  if (!m) return t;
  const n = m[2];
  return `${m[1] ? m[1] + " " : ""}${n.slice(0, 3)} ${n.slice(3, 5)} ${n.slice(5, 7)} ${n.slice(7)}`;
}
