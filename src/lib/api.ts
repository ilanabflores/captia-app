import { NextResponse } from "next/server";
import { z } from "zod";
import { limitar } from "@/lib/rate-limit";
import { ErrorPlataforma, orgDeToken } from "@/lib/plataforma";

export const respuesta = (datos: unknown, status = 200) => NextResponse.json(datos, { status, headers: { "Cache-Control": "no-store" } });
export const fallo = (mensaje: string, status = 400) => respuesta({ success: false, error: mensaje }, status);

/** Envuelve un endpoint: autentica con Bearer, limita el uso y traduce los errores a JSON. */
export function endpoint(fn: (orgId: string, req: Request, params: any) => Promise<Response>) {
  return async (req: Request, { params }: { params: Promise<Record<string, string>> }) => {
    try {
      const orgId = await orgDeToken(req.headers.get("authorization"));
      if (!orgId) return fallo("Falta el token o no es válido. Usa la cabecera «Authorization: Bearer cap_…».", 401);
      if (!limitar(`api:${orgId}`, 120, 60_000)) return fallo("Demasiadas peticiones. Prueba en un minuto.", 429);
      return await fn(orgId, req, await params);
    } catch (e) {
      if (e instanceof ErrorPlataforma) return fallo(e.message, e.codigo);
      if (e instanceof z.ZodError) return fallo(e.issues.map((i) => i.message).join("; "));
      console.error("[api]", e);
      return fallo("Error interno", 500);
    }
  };
}

export async function cuerpo(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? b : {};
  } catch {
    return {};
  }
}

export const idValido = (id: string) => z.string().uuid().safeParse(id).success;
