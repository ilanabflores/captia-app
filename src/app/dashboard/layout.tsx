import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, orgActual, signOut } from "@/auth";
import { withOrg } from "@/lib/db";
import { estadoWorker } from "@/lib/monitoreo";
import { AvisoWorker } from "@/components/AvisoWorker";
import { Lateral, Pestanas } from "./plataforma/Navegacion";

export const dynamic = "force-dynamic";

/** Marco único de toda la aplicación (portada, empresas seguidas y herramientas): barra lateral, pestañas y contenido. Ocupa la pantalla completa, como un playground. */
export default async function MarcoDashboard({ children }: { children: ReactNode }) {
  const org = await orgActual();
  if (!org) redirect("/login");
  const sesion = await auth();
  const uso = await withOrg(org, async (c) => (await c.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE estado='SUCCEEDED')::int AS ok FROM saas_runs WHERE creado_en > now() - interval '30 days'")).rows[0]);
  const sinVer = await withOrg(org, async (c) => (await c.query("SELECT count(*)::int AS n FROM saas_alertas WHERE revisada = false")).rows[0].n as number);
  const worker = await estadoWorker();
  async function salir() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }
  return (
    <div className="pf">
      <Lateral email={sesion?.user?.email ?? "sesión"} runs={uso.n} exitosos={uso.ok} salir={salir} sinVer={sinVer} />
      <div className="pf-principal">
        <div className="pf-barra-sup"><Link href="/dashboard/plataforma/tokens">Claves de API</Link></div>
        <div className="pf-contenido">
          <AvisoWorker estado={worker} />
          <Pestanas />
          {children}
        </div>
      </div>
    </div>
  );
}
