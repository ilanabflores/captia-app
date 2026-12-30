import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "@/lib/db";
import { limitar } from "@/lib/rate-limit";

const schema = z.object({
  organizacion: z.string().trim().min(2).max(120),
  nombre: z.string().trim().min(1).max(120),
  email: z.string().email().max(200),
  password: z.string().min(10, "Mínimo 10 caracteres").max(200),
});

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "desconocida";
  if (!limitar(`registro:${ip}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Demasiados intentos. Prueba más tarde." }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos no válidos" }, { status: 400 });
  }
  const { organizacion, nombre, password } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const hash = await bcrypt.hash(password, 12);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const org = await client.query(
      "INSERT INTO saas_organizaciones (nombre) VALUES ($1) RETURNING id",
      [organizacion]
    );
    await client.query(
      "INSERT INTO saas_usuarios (organizacion_id, email, password_hash, nombre) VALUES ($1,$2,$3,$4)",
      [org.rows[0].id, email, hash, nombre]
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (e) {
    await client.query("ROLLBACK");
    if ((e as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "Ese email ya está registrado" }, { status: 409 });
    }
    return NextResponse.json({ error: "No se pudo crear la cuenta" }, { status: 500 });
  } finally {
    client.release();
  }
}
