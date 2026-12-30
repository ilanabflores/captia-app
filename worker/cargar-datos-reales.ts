// Carga en tu organización las 50 empresas reales del dashboard "Captia — Dashboard con datos reales"
// (agencias, comida y bebida, fitness, beauty, legal), con su análisis de la web hecho con IA, sus redes
// comprobadas y la alerta de cambio detectada. Es idempotente: las webs que ya existen no se duplican.
//
// Uso: DATABASE_URL=... npm run datos:cargar -- --email=tu@correo.com [--archivo=db/seed/dashboard-datos-reales.json] [--simular] [--subir-plan]
//
// Las fuentes web se crean sin leer (ultima_ejecucion vacía): el worker las lee con el scraper propio, con
// robots.txt y pausa por dominio. La nota y el nº de reseñas de Google son del snapshot del 11 dic 2026 y se
// etiquetan como tal: no se actualizan solos (las reseñas de Google se consultan en vivo, no se almacenan).
import fs from "node:fs";
import path from "node:path";
import { pool, withOrg } from "../src/lib/db";

type Red = { red: string; url: string; usuario?: string; verificado?: boolean };
type Empresa = {
  name: string; web: string; rubro: string; sector?: string; rating: number | null; num_reviews: number | null;
  redes: Red[]; alertas: { revisada: boolean; fecha_deteccion: string; descripcion_cambio: string }[];
  analisis: { resumen?: string; servicios?: string; tecnologias?: string; propuesta_valor?: string; fecha_analisis?: string } | null;
};

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
const flag = (n: string) => process.argv.includes(`--${n}`);

/** Quita parámetros de seguimiento (utm_*) y la barra final: así la misma web no se duplica. */
export function limpiarWeb(u: string): string {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^utm_/i.test(k)) x.searchParams.delete(k);
    let s = x.toString();
    if (x.pathname === "/" && !x.search) s = s.replace(/\/$/, "");
    return s.replace(/\/$/, "");
  } catch { return u; }
}

/** Nombre corto: "Agencia Influencers Madrid | Hello Monday" → "Hello Monday". */
export function nombreCorto(n: string): string {
  const p = n.split(/\s*(?:\||\/\/|\s[-–]\s)\s*/).filter(Boolean);
  let s = p[0] || n;
  if (/^agencia/i.test(s) && p[1]) s = p[1];
  return s.trim();
}

async function main() {
  const email = arg("email");
  if (!email) throw new Error("Falta --email=tu@correo.com (la cuenta que recibirá las empresas)");
  const archivo = path.resolve(arg("archivo") ?? path.join(__dirname, "../db/seed/dashboard-datos-reales.json"));
  const datos = JSON.parse(fs.readFileSync(archivo, "utf8")) as { competidores: Empresa[]; generado: string };
  const simular = flag("simular");

  const u = await pool.query("SELECT organizacion_id FROM saas_usuarios WHERE email = $1", [email]);
  if (!u.rows[0]) throw new Error(`No existe el usuario ${email}`);
  const org: string = u.rows[0].organizacion_id;
  const origen = `Snapshot del dashboard (${datos.generado.slice(0, 10)})`;
  const etiquetaGoogle = `Google Maps · snapshot ${datos.generado.slice(0, 10)} (dato de ejemplo)`;

  const r = await withOrg(org, async (c) => {
    const existentes = new Map<string, string>(
      (await c.query("SELECT id, web FROM saas_competidores WHERE organizacion_id = $1", [org])).rows
        .map((x) => [limpiarWeb(x.web ?? "").toLowerCase(), x.id as string])
    );
    const plan = (await c.query(
      "SELECT p.max_competidores, o.plan, (SELECT count(*)::int FROM saas_competidores WHERE organizacion_id = o.id) AS n FROM saas_organizaciones o JOIN saas_planes p ON p.nombre = o.plan WHERE o.id = $1", [org])).rows[0];
    const nuevas = datos.competidores.filter((e) => !existentes.has(limpiarWeb(e.web).toLowerCase()));
    const yaEstaban = datos.competidores.filter((e) => existentes.has(limpiarWeb(e.web).toLowerCase()));
    if (plan && plan.n + nuevas.length > plan.max_competidores) {
      if (flag("subir-plan")) {
        if (!simular) await c.query("UPDATE saas_organizaciones SET plan = 'agency' WHERE id = $1", [org]);
        console.log(`Plan ${plan.plan} → agency (el límite era ${plan.max_competidores}).`);
      } else {
        console.log(`Aviso: el plan ${plan.plan} permite ${plan.max_competidores} competidores y habrá ${plan.n + nuevas.length}. Usa --subir-plan para pasar a "agency".`);
      }
    }
    const c0 = { empresas: 0, saltadas: yaEstaban.length, redes: 0, analisis: 0, valoraciones: 0, alertas: 0 };
    if (simular) { c0.empresas = nuevas.length; return c0; }

    // Empresas que ya estaban: solo se repone el análisis con IA si falta (no se toca nada más).
    for (const e of yaEstaban) {
      const id = existentes.get(limpiarWeb(e.web).toLowerCase())!;
      const a = e.analisis;
      if (!a) continue;
      const hay = await c.query("SELECT 1 FROM saas_analisis WHERE competidor_id = $1 AND resumen IS NOT NULL", [id]);
      if (hay.rowCount) continue;
      await c.query(
        "INSERT INTO saas_analisis (organizacion_id, competidor_id, propuesta_valor, servicios, resumen, tecnologias, origen, creado_en) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::timestamptz, now()))",
        [org, id, a.propuesta_valor ?? null, a.servicios ?? null, a.resumen ?? null, a.tecnologias ?? null, origen, a.fecha_analisis ?? null]);
      c0.analisis++;
    }

    for (const e of nuevas) {
      const web = limpiarWeb(e.web);
      const comp = (await c.query(
        "INSERT INTO saas_competidores (organizacion_id, nombre, sector, web) VALUES ($1,$2,$3,$4) RETURNING id",
        [org, nombreCorto(e.name), e.rubro, web])).rows[0];
      const fuente = (await c.query(
        "INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url, frecuencia) VALUES ($1,$2,'web',$3,'semanal') RETURNING id",
        [org, comp.id, web])).rows[0];
      c0.empresas++;

      const redes = Object.fromEntries((e.redes ?? []).filter((x) => x.verificado !== false).map((x) => [x.red, x.url]));
      if (Object.keys(redes).length) {
        await c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, valor_texto) VALUES ($1,$2,'redes',$3)", [org, comp.id, JSON.stringify(redes)]);
        c0.redes++;
      }
      if (e.analisis) {
        const a = e.analisis;
        await c.query(
          "INSERT INTO saas_analisis (organizacion_id, competidor_id, propuesta_valor, servicios, resumen, tecnologias, origen, creado_en) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::timestamptz, now()))",
          [org, comp.id, a.propuesta_valor ?? null, a.servicios ?? null, a.resumen ?? null, a.tecnologias ?? null, origen, a.fecha_analisis ?? null]);
        c0.analisis++;
      }
      if (e.rating != null) {
        await c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, etiqueta, valor_num) VALUES ($1,$2,'valoracion',$3,$4)", [org, comp.id, etiquetaGoogle, e.rating]);
        c0.valoraciones++;
      }
      if (e.num_reviews != null) {
        await c.query("INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, etiqueta, valor_num) VALUES ($1,$2,'resenas',$3,$4)", [org, comp.id, etiquetaGoogle, e.num_reviews]);
      }
      for (const al of e.alertas ?? []) {
        await c.query("INSERT INTO saas_alertas (organizacion_id, fuente_id, descripcion, revisada, creada_en) VALUES ($1,$2,$3,$4,$5)",
          [org, fuente.id, al.descripcion_cambio, !!al.revisada, al.fecha_deteccion]);
        c0.alertas++;
      }
    }
    return c0;
  });
  console.log(simular ? "SIMULACIÓN (no se ha guardado nada):" : "✓ Cargado:", r);
  await pool.end();
}
main().catch((e) => { console.error("✗", e.message); process.exit(1); });
