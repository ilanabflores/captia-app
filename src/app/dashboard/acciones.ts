"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { orgActual, signOut } from "@/auth";
import { withOrg, pool } from "@/lib/db";
import { validarUrlPublica } from "@/lib/url-guard";
import { altaCompetidor } from "@/lib/competidores";
import { SECTORES } from "@/lib/osm";

/** El sector llega como clave («cafeterias») y se guarda su etiqueta («Cafeterías»). Una clave desconocida se ignora. */
const sectorDe = (v: FormDataEntryValue | null) => SECTORES[String(v ?? "")]?.etiqueta ?? "";

async function exigirOrg(): Promise<string> {
  const org = await orgActual();
  if (!org) redirect("/login");
  return org;
}

const conError = (ruta: string, mensaje: string): never => redirect(`${ruta}?error=${encodeURIComponent(mensaje)}`);

export async function anadirCompetidor(formData: FormData) {
  const org = await exigirOrg();
  const entrada = String(formData.get("web") ?? "").trim();
  // Si no parece una dirección web (sin punto ni http), es un nombre: se busca y la persona elige
  if (entrada && !/^https?:\/\//i.test(entrada) && !entrada.includes(".") && !formData.get("nombre")) {
    redirect(`/dashboard/plataforma/buscar?q=${encodeURIComponent(entrada.slice(0, 80))}`);
  }
  const r = await altaCompetidor(org, entrada, String(formData.get("nombre") ?? ""), sectorDe(formData.get("sector")));
  if (!r.ok) {
    if (r.motivo === "repetido") conError(`/dashboard/${r.id}`, r.mensaje);
    conError("/dashboard", r.mensaje);
  }
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

/** Vigila de golpe las empresas de una búsqueda por sector y zona (hasta el límite del plan). */
export async function vigilarVarias(formData: FormData) {
  const org = await exigirOrg();
  const webs = formData.getAll("web").map(String).slice(0, 60);
  const nombres = formData.getAll("nombre").map(String);
  let nuevas = 0;
  let aviso = "";
  for (let i = 0; i < webs.length; i++) {
    const r = await altaCompetidor(org, webs[i], nombres[i] ?? "", sectorDe(formData.get("sector")));
    if (r.ok) nuevas++;
    else if (r.motivo === "limite") {
      aviso = ` Te paraste en el límite de tu plan: ${r.mensaje.toLowerCase()}.`;
      break;
    }
  }
  revalidatePath("/dashboard");
  conError("/dashboard", `Añadidas ${nuevas} empresas a vigilancia.${aviso} Su web se lee en unos minutos.`);
}

export async function borrarCompetidor(formData: FormData) {
  const org = await exigirOrg();
  const id = z.string().uuid().safeParse(formData.get("competidor"));
  if (!id.success) conError("/dashboard", "Esa empresa no existe");
  // RLS limita el borrado a la organización; fuentes, métricas y alertas caen por ON DELETE CASCADE
  await withOrg(org, (c) => c.query("DELETE FROM saas_competidores WHERE id = $1", [id.data]));
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard");
}

const fuenteSchema = z.object({
  competidor: z.string().uuid(),
  tipo: z.enum(["producto", "web"]),
  frecuencia: z.enum(["diaria", "semanal"]),
  url: z.string().trim().max(2000),
});

export async function anadirFuente(formData: FormData) {
  const org = await exigirOrg();
  const parsed = fuenteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) conError("/dashboard", "Datos de la fuente no válidos");
  const { competidor, tipo, frecuencia } = parsed.data!;
  const ruta = `/dashboard/${competidor}`;
  let url = "";
  try {
    url = await validarUrlPublica(parsed.data!.url);
  } catch {
    conError(ruta, "La URL no es válida: debe ser una dirección pública que empiece por http:// o https://");
  }
  const plan = await pool.query(
    "SELECT p.frecuencia_minima FROM saas_organizaciones o JOIN saas_planes p ON p.nombre=o.plan WHERE o.id=$1",
    [org]
  );
  if (frecuencia === "diaria" && plan.rows[0]?.frecuencia_minima !== "diaria") {
    conError(ruta, "Tu plan solo permite lecturas semanales");
  }
  const error = await withOrg(org, async (c) => {
    // Con RLS, esta consulta solo encuentra el competidor si es de esta organización
    const comp = await c.query("SELECT web FROM saas_competidores WHERE id = $1 FOR UPDATE", [competidor]);
    if (!comp.rowCount) return "Esa empresa no existe";
    const rep = await c.query(
      "SELECT 1 FROM saas_fuentes WHERE competidor_id = $1 AND tipo = $2 AND url = $3",
      [competidor, tipo, url]
    );
    if (rep.rowCount) return "Esa fuente ya está añadida";
    await c.query(
      "INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url, frecuencia) VALUES ($1,$2,$3,$4,$5)",
      [org, competidor, tipo, url, frecuencia]
    );
    return null;
  });
  if (error) conError(ruta, error);
  revalidatePath("/dashboard", "layout");
  redirect(ruta);
}

export async function salir() {
  await signOut({ redirectTo: "/login" });
}
