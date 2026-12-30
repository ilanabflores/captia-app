"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { orgActual } from "@/auth";
import { withOrg } from "@/lib/db";

async function exigirOrg(): Promise<string> {
  const org = await orgActual();
  if (!org) redirect("/login");
  return org;
}

export async function marcarVista(formData: FormData) {
  const org = await exigirOrg();
  const id = z.string().uuid().safeParse(formData.get("alerta"));
  if (!id.success) return;
  await withOrg(org, (c) => c.query("UPDATE saas_alertas SET revisada = true WHERE id = $1", [id.data]));
  revalidatePath("/dashboard/notificaciones");
  revalidatePath("/dashboard", "layout");
}

export async function marcarTodasVistas() {
  const org = await exigirOrg();
  await withOrg(org, (c) => c.query("UPDATE saas_alertas SET revisada = true WHERE revisada = false"));
  revalidatePath("/dashboard/notificaciones");
  revalidatePath("/dashboard", "layout");
}
