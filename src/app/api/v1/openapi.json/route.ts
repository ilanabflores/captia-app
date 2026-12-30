import { NextResponse } from "next/server";
import { especificacion } from "@/lib/openapi";

// Pública (no contiene datos): sirve para importar la API en Postman, Insomnia o un generador de clientes.
export const GET = (req: Request) => {
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return NextResponse.json(especificacion(`${proto}://${host}`), { headers: { "Cache-Control": "public, max-age=300" } });
};
