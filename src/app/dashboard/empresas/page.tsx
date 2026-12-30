import { redirect } from "next/navigation";

// Antes había dos buscadores de empresas (este y el de la plataforma). Ahora hay uno solo: /dashboard/plataforma/buscar.
export default async function Empresas({ searchParams }: { searchParams: Promise<{ q?: string; error?: string }> }) {
  const { q, error } = await searchParams;
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (error) p.set("error", error);
  redirect(`/dashboard/plataforma/buscar${p.size ? `?${p}` : ""}`);
}
