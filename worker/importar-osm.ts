// Importa los puntos de OpenStreetMap con datos de contacto (web, teléfono, email, redes) de Madrid.
// Uso: npm run osm:importar -- [--bbox=sur,oeste,norte,este] [--fuente=respuesta-overpass.json]
// Sin opciones pide toda la ciudad a Overpass (servidor público y gratuito: hazlo como mucho una vez por semana).
import { pool } from "../src/lib/db";
import { importarOsm, ATRIBUCION_OSM } from "../src/lib/osm-import";

async function main() {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
  const b = arg("bbox")?.split(",").map(Number);
  if (b && (b.length !== 4 || b.some((x) => !Number.isFinite(x)))) throw new Error("--bbox debe ser sur,oeste,norte,este (4 números)");
  const t0 = Date.now();
  const r = await importarOsm({ bbox: b as [number, number, number, number] | undefined, fuente: arg("fuente"), log: (m) => console.log("  " + m) });
  console.log(`✓ ${r.elementos.toLocaleString("es-ES")} elementos de OSM · ${r.guardados.toLocaleString("es-ES")} con negocio y contacto · ${r.retirados} retirados · carga ${r.estado}`);
  console.log(`Hecho en ${Math.round((Date.now() - t0) / 1000)} s. ${ATRIBUCION_OSM}.`);
  await pool.end();
}
main().catch((e) => { console.error("✗", e.message); process.exit(1); });
