import { redirect } from "next/navigation";
import { orgActual } from "@/auth";
import { listarRuns } from "@/lib/plataforma";
import { Refrescar } from "@/components/Refrescar";
import { Cabecera } from "../Cabecera";
import { TablaRuns } from "../TablaRuns";

export const dynamic = "force-dynamic";

export default async function Actividad() {
  const org = await orgActual();
  if (!org) redirect("/login");
  const runs = await listarRuns(org, 100);
  return (
    <>
      <Refrescar activo={runs.some((r) => r.estado === "QUEUED" || r.estado === "RUNNING" || r.estado === "ABORTING")} />
      <Cabecera migas={[{ texto: "Actividad" }]} />
      <div className="pf-titulo"><h1>Actividad</h1><p>Todas las ejecuciones de tu organización (las últimas 100), lanzadas a mano, por API o programadas.</p></div>
      <TablaRuns runs={runs} />
    </>
  );
}
