"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { orgActual } from "@/auth";
import { withOrg } from "@/lib/db";
import { altaCompetidor } from "@/lib/competidores";
import { limitar } from "@/lib/rate-limit";
import { refrescarRedes } from "@/lib/seguimiento";

const REDES_VALIDAS = new Set(["instagram", "facebook", "tiktok", "x", "youtube", "linkedin"]);

/** «Vigilar»: da de alta la empresa (la web se lee y se compara cada semana) y guarda las redes que ya conocemos. */
export async function vigilarEmpresa(formData: FormData) {
  const org = await orgActual();
  if (!org) redirect("/login");
  const web = String(formData.get("web") ?? "").trim();
  const nombre = String(formData.get("nombre") ?? "").trim().slice(0, 120);
  const actividad = String(formData.get("actividad") ?? "").trim().slice(0, 60);
  const destino = "/dashboard/plataforma/buscar";
  const vuelta = String(formData.get("volverA") ?? "");
  // Solo se vuelve a una pantalla de la propia plataforma (nunca a una dirección que venga de fuera)
  const volver = /^\/dashboard\/plataforma\/[a-z]/.test(vuelta) ? vuelta : `${destino}?q=${encodeURIComponent(String(formData.get("q") ?? "").slice(0, 80))}`;
  const sep = volver.includes("?") ? "&" : "?";
  if (!web) redirect(`${volver}${sep}error=${encodeURIComponent("Esta empresa no tiene web conocida: no hay nada que vigilar todavía.")}`);
  const r = await altaCompetidor(org, web, nombre, actividad);
  if (!r.ok) {
    if (r.motivo === "repetido") redirect(`/dashboard/${r.id}`);
    redirect(`${volver}${sep}error=${encodeURIComponent(r.mensaje)}`);
  }
  // Redes conocidas por OpenStreetMap: se guardan ya (https y red conocida), y el lector de la web añade las que encuentre
  const redes: Record<string, string> = {};
  for (const [red, url] of formData.getAll("red").map((v) => String(v).split("|", 2) as [string, string])) {
    if (!REDES_VALIDAS.has(red)) continue;
    try { if (new URL(url).protocol === "https:") redes[red] = url; } catch { /* enlace inválido */ }
  }
  if (Object.keys(redes).length) {
    await withOrg(org, (c) => c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, valor_texto) VALUES ($1,$2,'redes',$3)", [org, r.id, JSON.stringify(redes)]));
  }
  revalidatePath("/dashboard");
  redirect(`/dashboard/${r.id}`);
}

/** «Actualizar redes ahora»: lee las APIs oficiales y guarda lo que ha cambiado (máx. 20 veces por hora y organización). */
export async function actualizarRedes(formData: FormData) {
  const org = await orgActual();
  if (!org) redirect("/login");
  const id = String(formData.get("competidor") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/dashboard");
  if (!limitar(`redes:${org}`, 20, 3_600_000)) redirect(`/dashboard/${id}?error=${encodeURIComponent("Demasiadas actualizaciones de redes esta hora. Prueba más tarde.")}`);
  const existe = await withOrg(org, async (c) => (await c.query("SELECT 1 FROM saas_competidores WHERE id=$1", [id])).rowCount);
  if (!existe) redirect("/dashboard");
  await refrescarRedes(org, id);
  revalidatePath(`/dashboard/${id}`);
  redirect(`/dashboard/${id}`);
}
