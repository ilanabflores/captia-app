import { NextResponse } from "next/server";
import { orgDeToken } from "@/lib/plataforma";
import { limitar } from "@/lib/rate-limit";
import { manejarMensaje } from "@/lib/mcp";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const cab = { "Cache-Control": "no-store" };
const rpcError = (status: number, code: number, message: string) => NextResponse.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers: cab });

// MCP «Streamable HTTP»: el cliente envía JSON-RPC por POST con «Authorization: Bearer cap_…».
export async function POST(req: Request) {
  const org = await orgDeToken(req.headers.get("authorization"));
  if (!org) return rpcError(401, -32001, "Falta el token o no es válido. Usa «Authorization: Bearer cap_…».");
  if (!limitar(`mcp:${org}`, 120, 60_000)) return rpcError(429, -32002, "Demasiadas peticiones. Prueba en un minuto.");
  let cuerpo: unknown;
  try {
    cuerpo = await req.json();
  } catch {
    return rpcError(400, -32700, "JSON no válido");
  }
  if (Array.isArray(cuerpo)) {
    if (cuerpo.length === 0 || cuerpo.length > 20) return rpcError(400, -32600, "Lote no válido (1 a 20 mensajes)");
    const r = (await Promise.all(cuerpo.map((m) => manejarMensaje(org, m)))).filter((x) => x !== null);
    return r.length ? NextResponse.json(r, { headers: cab }) : new NextResponse(null, { status: 202, headers: cab });
  }
  const r = await manejarMensaje(org, cuerpo as never);
  return r === null ? new NextResponse(null, { status: 202, headers: cab }) : NextResponse.json(r, { headers: cab });
}

// No ofrecemos flujo SSE de servidor a cliente: lo indica el protocolo con 405.
export const GET = () => new NextResponse(null, { status: 405, headers: { ...cab, Allow: "POST" } });
export const DELETE = () => new NextResponse(null, { status: 405, headers: { ...cab, Allow: "POST" } });
