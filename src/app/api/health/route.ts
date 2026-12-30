import { NextResponse } from "next/server";
import { pool } from "@/lib/db";

export const dynamic = "force-dynamic";

// Pública y sin datos: sirve a EasyPanel, Docker y al script deploy/comprobar.sh para saber si la app y la base responden.
export async function GET() {
  try {
    await pool.query("SELECT 1");
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
