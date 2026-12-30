"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { orgActual } from "@/auth";
import { ACTORS } from "../../../../worker/actors";
import { abortarRun, activarProgramacion, borrarProgramacion, borrarToken, crearProgramacion, crearRun, crearToken, ErrorPlataforma } from "@/lib/plataforma";
import { borrarWebhook, crearWebhook, encolarPrueba, ErrorWebhook } from "@/lib/webhooks";
import { ErrorBusqueda } from "@/lib/places";
import { limitar } from "@/lib/rate-limit";
import { buscarConResenas, type LugarConResenas } from "@/lib/resenas";

async function exigirOrg(): Promise<string> {
  const org = await orgActual();
  if (!org) redirect("/login");
  return org;
}

/** Convierte el formulario del actor en su entrada: números, casillas y listas (una por línea). */
function entradaDeFormulario(slug: string, f: FormData): Record<string, unknown> {
  const actor = ACTORS[slug];
  const entrada: Record<string, unknown> = {};
  for (const c of actor?.campos ?? []) {
    const v = f.get(c.nombre);
    if (c.tipo === "casilla") entrada[c.nombre] = v === "on";
    else if (v == null || String(v).trim() === "") continue;
    else if (c.tipo === "numero") entrada[c.nombre] = Number(v);
    else if (c.tipo === "lista") entrada[c.nombre] = String(v).split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean);
    else entrada[c.nombre] = String(v).trim();
  }
  return entrada;
}

export async function lanzarActor(formData: FormData) {
  const org = await exigirOrg();
  const slug = String(formData.get("actor") ?? "");
  if (!ACTORS[slug]) redirect("/dashboard/plataforma");
  let id: string;
  try {
    id = (await crearRun(org, slug, entradaDeFormulario(slug, formData), "ui")).id;
  } catch (e) {
    if (!(e instanceof ErrorPlataforma)) throw e;
    redirect(`/dashboard/plataforma/${slug}?error=${encodeURIComponent(e.message)}`);
  }
  redirect(`/dashboard/plataforma/runs/${id}`);
}

export async function pararRun(formData: FormData) {
  const org = await exigirOrg();
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (id.success) await abortarRun(org, id.data);
  revalidatePath(`/dashboard/plataforma/runs/${formData.get("id")}`);
}

/** Devuelve el token en claro solo esta vez: en la base queda únicamente su hash. */
export async function nuevoToken(_previo: { token?: string }, formData: FormData): Promise<{ token?: string }> {
  const org = await exigirOrg();
  const token = await crearToken(org, String(formData.get("nombre") ?? ""));
  revalidatePath("/dashboard/plataforma/tokens");
  return { token };
}

export async function quitarToken(formData: FormData) {
  const org = await exigirOrg();
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (id.success) await borrarToken(org, id.data);
  revalidatePath("/dashboard/plataforma/tokens");
}

export async function programarActor(formData: FormData) {
  const org = await exigirOrg();
  const slug = String(formData.get("actor") ?? "");
  if (!ACTORS[slug]) redirect("/dashboard/plataforma");
  try {
    await crearProgramacion(org, slug, entradaDeFormulario(slug, formData), Number(formData.get("cada")), String(formData.get("nombre") ?? ""));
  } catch (e) {
    if (!(e instanceof ErrorPlataforma)) throw e;
    redirect(`/dashboard/plataforma/programaciones/nueva?actor=${slug}&error=${encodeURIComponent(e.message)}`);
  }
  redirect("/dashboard/plataforma/programaciones");
}

export async function cambiarProgramacion(formData: FormData) {
  const org = await exigirOrg();
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (id.success) {
    if (formData.get("accion") === "borrar") await borrarProgramacion(org, id.data);
    else await activarProgramacion(org, id.data, formData.get("accion") === "reanudar");
  }
  revalidatePath("/dashboard/plataforma/programaciones");
}

/** Devuelve el secreto en claro solo esta vez (para verificar la firma en tu servidor). */
export async function nuevoWebhook(_previo: { secreto?: string; error?: string }, formData: FormData): Promise<{ secreto?: string; error?: string }> {
  const org = await exigirOrg();
  try {
    const w = await crearWebhook(org, String(formData.get("url") ?? "").trim(), formData.getAll("evento").map(String), String(formData.get("actor") ?? "") || null);
    revalidatePath("/dashboard/plataforma/webhooks");
    return { secreto: w.secreto };
  } catch (e) {
    if (e instanceof ErrorWebhook) return { error: e.message };
    throw e;
  }
}

/** Reseñas de Google en vivo: el resultado va solo al navegador de quien pregunta; no se guarda en ningún sitio (condiciones de Google). */
export async function buscarResenas(_previo: { lugares?: LugarConResenas[]; error?: string; consulta?: string }, formData: FormData): Promise<{ lugares?: LugarConResenas[]; error?: string; consulta?: string }> {
  const org = await exigirOrg();
  const consulta = String(formData.get("consulta") ?? "").trim();
  const clave = process.env.GOOGLE_PLACES_API_KEY;
  if (!clave) return { consulta, error: "Falta configurar GOOGLE_PLACES_API_KEY en el servidor (ver README)." };
  if (!limitar(`places:${org}`, 30, 60 * 60 * 1000)) return { consulta, error: "Demasiadas consultas a Google en la última hora. Prueba más tarde." };
  try {
    return { consulta, lugares: await buscarConResenas(consulta, clave, Number(formData.get("max")) || 5) };
  } catch (e) {
    if (e instanceof ErrorBusqueda) return { consulta, error: e.message };
    throw e;
  }
}

export async function accionWebhook(formData: FormData) {
  const org = await exigirOrg();
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (id.success) {
    if (formData.get("accion") === "borrar") await borrarWebhook(org, id.data);
    else await encolarPrueba(org, id.data);
  }
  revalidatePath("/dashboard/plataforma/webhooks");
}
