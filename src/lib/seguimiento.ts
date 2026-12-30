// Seguimiento de las redes de un competidor: cada lectura guarda seguidores y últimas publicaciones (solo APIs oficiales)
// en saas_metricas, para poder comparar con la lectura anterior.
import type { PoolClient } from "pg";
import { pool, withOrg } from "@/lib/db";
import { analizarPerfil, clavesDeEntorno, consultarPerfil, consultarPublicaciones, type Claves, type Perfil } from "@/lib/redes";
import type { Entrada, Pub } from "@/lib/insights";

export type LecturaRed = { red: string; usuario: string; url: string; seguidores: number | null; nota: string | null; publicaciones: number };

/** Se vuelve a guardar el mismo número como mucho cada 12 h, para no llenar la tabla de copias iguales. */
const MIN_ENTRE_LECTURAS_MS = 12 * 3_600_000;

async function redesDe(c: PoolClient, competidor: string): Promise<Perfil[]> {
  const { rows } = await c.query("SELECT valor_texto FROM saas_metricas WHERE competidor_id=$1 AND tipo='redes' ORDER BY capturado_en DESC LIMIT 1", [competidor]);
  let enlaces: Record<string, string> = {};
  try { enlaces = JSON.parse(rows[0]?.valor_texto ?? "{}"); } catch { /* sin redes */ }
  return Object.values(enlaces).map((u) => analizarPerfil(String(u))).filter((p): p is Perfil => !!p);
}

export const hayClaves = (k: Claves = clavesDeEntorno()) => !!(k.youtube || (k.instagramToken && k.instagramId));

/** Lee las redes del competidor con las APIs oficiales y guarda lo que ha cambiado. */
export async function refrescarRedes(org: string, competidor: string, claves: Claves = clavesDeEntorno()): Promise<LecturaRed[]> {
  return withOrg(org, async (c) => {
    const perfiles = await redesDe(c, competidor);
    const salida: LecturaRed[] = [];
    for (const p of perfiles) {
      const [r, pubs] = await Promise.all([consultarPerfil(p, claves), consultarPublicaciones(p, claves, 5)]);
      const seg = r.metricas?.seguidores ?? null;
      if (seg != null) {
        const ult = (await c.query("SELECT valor_num, capturado_en FROM saas_metricas WHERE competidor_id=$1 AND tipo='seguidores' AND etiqueta=$2 ORDER BY capturado_en DESC LIMIT 1", [competidor, p.red])).rows[0];
        if (!ult || Number(ult.valor_num) !== seg || Date.now() - new Date(ult.capturado_en).getTime() > MIN_ENTRE_LECTURAS_MS)
          await c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, etiqueta, valor_num) VALUES ($1,$2,'seguidores',$3,$4)", [org, competidor, p.red, seg]);
      }
      if (pubs.length) {
        const ult = (await c.query("SELECT valor_texto FROM saas_metricas WHERE competidor_id=$1 AND tipo='publicaciones' AND etiqueta=$2 ORDER BY capturado_en DESC LIMIT 1", [competidor, p.red])).rows[0];
        const json = JSON.stringify(pubs.map(({ texto, fecha, url, meGusta, comentarios }) => ({ texto, fecha, url, meGusta, comentarios })));
        if (ult?.valor_texto !== json) await c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, etiqueta, valor_texto) VALUES ($1,$2,'publicaciones',$3,$4)", [org, competidor, p.red, json]);
      }
      salida.push({ red: p.red, usuario: p.usuario, url: p.url, seguidores: seg, nota: r.nota, publicaciones: pubs.length });
    }
    return salida;
  });
}

/** Todo lo guardado que necesitan los insights, leído de un competidor. */
export async function leerSeguimiento(c: PoolClient, competidor: string): Promise<Pick<Entrada, "seguidores" | "publicaciones" | "valoracion" | "resenas">> {
  const seg = (await c.query("SELECT etiqueta, valor_num, capturado_en FROM saas_metricas WHERE competidor_id=$1 AND tipo='seguidores' ORDER BY capturado_en", [competidor])).rows;
  const seguidores: Entrada["seguidores"] = {};
  for (const r of seg) (seguidores[r.etiqueta] ??= []).push({ valor: Number(r.valor_num), fecha: r.capturado_en });
  const pub = (await c.query("SELECT etiqueta, valor_texto, capturado_en FROM saas_metricas WHERE competidor_id=$1 AND tipo='publicaciones' ORDER BY capturado_en DESC", [competidor])).rows;
  const publicaciones: Entrada["publicaciones"] = {};
  for (const r of pub) {
    let lista: Pub[] = [];
    try { lista = JSON.parse(r.valor_texto); } catch { continue; }
    const p = publicaciones[r.etiqueta];
    if (!p) publicaciones[r.etiqueta] = { actual: lista, fechaActual: r.capturado_en };
    else if (!p.anterior) p.anterior = lista;
  }
  const serie = async (tipo: string) => (await c.query("SELECT valor_num, capturado_en FROM saas_metricas WHERE competidor_id=$1 AND tipo=$2 AND valor_num IS NOT NULL ORDER BY capturado_en", [competidor, tipo])).rows.map((r) => ({ valor: Number(r.valor_num), fecha: r.capturado_en as Date }));
  return { seguidores, publicaciones, valoracion: await serie("valoracion"), resenas: await serie("resenas") };
}

/** Para el ejecutor: refresca las redes de todos los competidores que tengan alguna red conocida. */
export async function refrescarTodasLasRedes(maxPorOrg = 50): Promise<number> {
  const claves = clavesDeEntorno();
  if (!hayClaves(claves)) return 0;
  const orgs = (await pool.query("SELECT id FROM saas_organizaciones")).rows.map((r) => r.id as string);
  let n = 0;
  for (const org of orgs) {
    const ids = await withOrg(org, async (c) => (await c.query("SELECT DISTINCT competidor_id FROM saas_metricas WHERE tipo='redes' LIMIT $1", [maxPorOrg])).rows.map((r) => r.competidor_id as string));
    for (const id of ids) { try { await refrescarRedes(org, id, claves); n++; } catch (e) { console.error("[redes]", id, (e as Error).message); } }
  }
  return n;
}
