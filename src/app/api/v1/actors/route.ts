import { ACTORS } from "../../../../../worker/actors";
import { endpoint, respuesta } from "@/lib/api";

export const GET = endpoint(async () =>
  respuesta({ success: true, data: Object.values(ACTORS).map((a) => ({ slug: a.slug, nombre: a.nombre, descripcion: a.descripcion, categoria: a.categoria, campos: a.campos, ejemplo: a.ejemplo })) })
);
