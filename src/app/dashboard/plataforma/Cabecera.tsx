import Link from "next/link";

/** Migas de pan: la navegación principal está en la barra lateral del marco de la plataforma. */
export function Cabecera({ migas }: { migas?: { texto: string; href?: string }[] }) {
  if (!migas?.length) return null;
  return (
    <nav className="migas">
      <Link href="/dashboard/plataforma">Plataforma</Link>
      {migas.map((m) => (
        <span key={m.texto} style={{ display: "contents" }}><span>/</span>{m.href ? <Link href={m.href}>{m.texto}</Link> : <b>{m.texto}</b>}</span>
      ))}
    </nav>
  );
}

export const ESTADOS_RUN: Record<string, { texto: string; clase: string }> = {
  QUEUED: { texto: "En cola", clase: "pendiente" },
  RUNNING: { texto: "En marcha", clase: "aviso" },
  ABORTING: { texto: "Parando…", clase: "aviso" },
  SUCCEEDED: { texto: "Terminado", clase: "ok" },
  FAILED: { texto: "Falló", clase: "error" },
  ABORTED: { texto: "Detenido", clase: "robots" },
};

export const EstadoRun = ({ estado }: { estado: string }) => (
  <span className={`estado ${ESTADOS_RUN[estado]?.clase ?? "error"}`}>{ESTADOS_RUN[estado]?.texto ?? estado}</span>
);

export const duracion = (ini: Date | null, fin: Date | null) => {
  if (!ini) return "—";
  const s = Math.max(0, Math.round(((fin ?? new Date()).getTime() - ini.getTime()) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
