// Recolector de empresas reales por sector y zona, desde OpenStreetMap (datos abiertos, licencia ODbL).
// Uso: npx tsx worker/recolectar.ts <sector> [zona] [--radio=1500] [--max=50] [--salida=fichero.json] [--org=<uuid>]
import fs from "node:fs";
import dns from "node:dns/promises";
import { fetchPagina } from "./fetcher";
import { recolectar, SECTORES, ZONAS } from "../src/lib/osm";

/** Comprueba que la web existe. Si una ficha concreta ya no existe (404) pero la portada sí, usa la portada. null = muerta. */
async function webViva(web: string): Promise<string | null> {
  const u = new URL(web);
  try {
    await dns.lookup(u.hostname);
  } catch {
    return null; // el dominio ya no existe
  }
  const r = await fetchPagina(web);
  if (r.estado === "ok" || r.estado === "bloqueado" || r.estado === "robots") return web; // existe aunque no se pueda leer
  if (u.pathname !== "/" || u.search) {
    const portada = await fetchPagina(u.origin + "/");
    if (portada.estado !== "error") return u.origin + "/";
  }
  return /HTTP 4(04|10)|HTTP 5/.test(r.motivo) ? null : web; // fallos de red puntuales no la descartan
}

async function main() {
  const args = process.argv.slice(2);
  const pos = args.filter((a) => !a.startsWith("--"));
  const opt = (n: string) => args.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];
  if (!pos[0]) {
    console.log("Uso: npx tsx worker/recolectar.ts <sector> [zona] [--radio=1500] [--max=50] [--salida=f.json] [--org=<uuid>]");
    console.log("Sectores:", Object.keys(SECTORES).join(", "));
    console.log("Zonas:   ", Object.keys(ZONAS).join(", "));
    return;
  }
  const lista = await recolectar(pos[0], pos[1] ?? "sol", Number(opt("radio") ?? 1500), Number(opt("max") ?? 50), webViva);
  const conWeb = lista.filter((e) => e.web && !e.soloRedes);
  console.log(`${lista.length} empresas de «${SECTORES[pos[0]].etiqueta}» cerca de ${ZONAS[pos[1] ?? "sol"].etiqueta}: ${conWeb.length} con web propia, ${lista.filter((e) => e.soloRedes).length} solo con redes, ${lista.filter((e) => !e.web).length} sin web en OpenStreetMap`);
  for (const e of lista.slice(0, 15)) console.log(`  ${e.nombre} | ${e.web ?? "—"} | ${e.telefono ?? "—"} | ${e.origen.id}`);
  const salida = opt("salida");
  if (salida) fs.writeFileSync(salida, JSON.stringify(lista, null, 1));

  const org = opt("org");
  if (org) {
    const { altaCompetidor } = await import("../src/lib/competidores");
    const { pool } = await import("../src/lib/db");
    let nuevas = 0;
    for (const e of conWeb) {
      const r = await altaCompetidor(org, e.web!, e.nombre, SECTORES[pos[0]].etiqueta);
      if (r.ok) nuevas++;
      else if (r.motivo === "limite") {
        console.log(`Se paró al llegar al límite del plan: ${r.mensaje}`);
        break;
      }
    }
    console.log(`Añadidas a vigilancia: ${nuevas}. El scraper leerá sus webs en el próximo ciclo.`);
    await pool.end();
  }
}
if (process.argv[1]?.endsWith("recolectar.ts")) main().catch((e) => { console.error("✗", e.message); process.exit(1); });
