import { NextResponse } from "next/server";
import { z } from "zod";
import { orgActual } from "@/auth";
import { withOrg } from "@/lib/db";
import { altaCompetidor } from "@/lib/competidores";

export async function GET() {
  const orgId = await orgActual();
  if (!orgId) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const rows = await withOrg(orgId, async (c) =>
    (await c.query("SELECT id, nombre, web, creado_en FROM saas_competidores ORDER BY creado_en DESC")).rows
  );
  return NextResponse.json(rows);
}

const schema = z.object({
  nombre: z.string().trim().min(1).max(120),
  web: z.string().trim().max(500),
});

export async function POST(req: Request) {
  const orgId = await orgActual();
  if (!orgId) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos no válidos" }, { status: 400 });

  const r = await altaCompetidor(orgId, parsed.data.web, parsed.data.nombre);
  if (!r.ok) {
    const status = { url: 400, limite: 403, repetido: 409 }[r.motivo];
    return NextResponse.json({ error: r.mensaje }, { status });
  }
  return NextResponse.json({ id: r.id, nombre: r.nombre, web: r.web }, { status: 201 });
}
