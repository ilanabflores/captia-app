import Link from "next/link";
import { ACTORS } from "../../../../worker/actors";
import type { listarRuns } from "@/lib/plataforma";
import { EstadoRun, duracion } from "./Cabecera";

export function TablaRuns({ runs }: { runs: Awaited<ReturnType<typeof listarRuns>> }) {
  if (runs.length === 0) return <p className="tenue">Todavía no has lanzado nada.</p>;
  return (
    <div className="pf-panel">
      <table>
        <thead><tr><th>Actor</th><th>Estado</th><th>Resultados</th><th>Duración</th><th>Origen</th><th>Cuándo</th><th /></tr></thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td>{ACTORS[r.actor]?.nombre ?? r.actor}</td>
              <td><EstadoRun estado={r.estado} /></td>
              <td>{r.stats.items ?? 0}</td>
              <td>{duracion(r.inicio, r.fin)}</td>
              <td className="tenue">{r.origen}</td>
              <td className="tenue">{new Date(r.creado_en).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
              <td><Link href={`/dashboard/plataforma/runs/${r.id}`}>Ver</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
