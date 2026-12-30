// Importa el Censo de locales y sus actividades de Madrid (datos abiertos, CC BY 4.0) a la tabla de referencia.
// Uso: npm run censo:importar -- [--fuente=<url o fichero.csv>] [--cp-fuente=<url o fichero>] [--sin-cp] [--max-filas=N]
// Sin opciones descarga los dos ficheros del portal (~215 MB en total) en streaming, sin cargarlos en memoria.
import { pool } from "../src/lib/db";
import { completarCodigoPostal, importarCenso, URL_ACTIVIDADES, URL_LOCALES } from "../src/lib/censo";

async function main() {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");
  const maxFilas = arg("max-filas") ? Number(arg("max-filas")) : undefined;
  const t0 = Date.now();
  console.log(`Importando ${arg("fuente") ?? URL_ACTIVIDADES}`);
  const r = await importarCenso({ fuente: arg("fuente"), maxFilas, log: (m) => console.log("  " + m) });
  console.log(`✓ ${r.filas.toLocaleString("es-ES")} filas · ${r.locales.toLocaleString("es-ES")} locales · ${r.descartadas} descartadas · ${r.retiradas} retiradas · carga ${r.estado}`);
  if (!process.argv.includes("--sin-cp")) {
    console.log(`Completando códigos postales desde ${arg("cp-fuente") ?? URL_LOCALES}`);
    console.log(`✓ ${(await completarCodigoPostal(arg("cp-fuente") ?? URL_LOCALES, { maxFilas })).toLocaleString("es-ES")} locales con código postal`);
  }
  console.log(`Hecho en ${Math.round((Date.now() - t0) / 1000)} s. Fuente: Ayuntamiento de Madrid, datos.madrid.es (CC BY 4.0).`);
  await pool.end();
}
main().catch((e) => { console.error("✗", e.message); process.exit(1); });
