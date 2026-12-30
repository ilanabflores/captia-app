// Alta de competidores, compartida por el dashboard y la API.
import { withOrg, pool } from "@/lib/db";
import { validarUrlPublica } from "@/lib/url-guard";

/** "https://www.Hola.coffee/tienda?x=1" → "hola.coffee": lo que identifica a una web para no repetirla. */
export function claveWeb(web: string): string {
  return new URL(web).hostname.toLowerCase().replace(/^www\./, "");
}

export type Alta =
  | { ok: true; id: string; nombre: string; web: string }
  | { ok: false; motivo: "url" | "limite" | "repetido"; mensaje: string; id?: string };

export async function altaCompetidor(org: string, entrada: string, nombreDado = "", sector = ""): Promise<Alta> {
  let texto = entrada.trim();
  let web = "";
  // Solo un nombre ("zara"): se prueba nombre.com y nombre.es y se usa el primero que existe
  if (/^[a-z0-9-]{2,63}$/i.test(texto)) {
    const nombre1 = texto;
    for (const tld of ["com", "es"]) {
      try {
        web = await validarUrlPublica(`https://${nombre1}.${tld}`);
        if (!nombreDado.trim()) nombreDado = nombre1.charAt(0).toUpperCase() + nombre1.slice(1);
        break;
      } catch {
        /* prueba la siguiente */
      }
    }
  }
  if (!web) {
    // Se puede escribir "hola.coffee" sin https://
    if (texto && !/^[a-z][a-z0-9+.-]*:/i.test(texto)) texto = `https://${texto}`;
    try {
      web = await validarUrlPublica(texto);
    } catch {
      return { ok: false, motivo: "url", mensaje: "No encontramos esa web. Escribe su dirección completa, por ejemplo: hola.coffee" };
    }
  }
  const clave = claveWeb(web);
  const nombre = (nombreDado.trim() || clave).slice(0, 120);
  const plan = await pool.query(
    "SELECT p.max_competidores FROM saas_organizaciones o JOIN saas_planes p ON p.nombre=o.plan WHERE o.id=$1",
    [org]
  );
  const max: number = plan.rows[0]?.max_competidores ?? 0;

  return withOrg(org, async (c): Promise<Alta> => {
    // Un alta cada vez por organización: así dos clics seguidos no crean duplicados ni saltan el límite
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`alta:${org}`]);
    const { rows } = await c.query("SELECT id, web FROM saas_competidores");
    const repetido = rows.find((r) => {
      try {
        return r.web && claveWeb(r.web) === clave;
      } catch {
        return false;
      }
    });
    if (repetido) return { ok: false, motivo: "repetido", mensaje: "Ya estás vigilando esa web", id: repetido.id };
    if (rows.length >= max) return { ok: false, motivo: "limite", mensaje: `Tu plan permite ${max} competidores` };
    const ins = await c.query(
      "INSERT INTO saas_competidores (organizacion_id, nombre, web, sector) VALUES ($1,$2,$3,$4) RETURNING id",
      [org, nombre, web, sector.trim().slice(0, 60) || null]
    );
    await c.query(
      "INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url) VALUES ($1,$2,'web',$3)",
      [org, ins.rows[0].id, web]
    );
    return { ok: true, id: ins.rows[0].id, nombre, web };
  });
}
