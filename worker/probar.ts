// Prueba una URL sin tocar la base de datos:  npm run probar -- https://tienda.com/producto
import { leerPagina } from "./leer";
import { cerrarNavegador } from "./navegador";
import { extraerProducto } from "./extract";

async function main() {
  const url = process.argv[2];
  if (!url) {
    console.error("Uso: npm run probar -- <url>");
    process.exit(1);
  }
  const r = await leerPagina(url);
  console.log("Descarga:", r.estado, r.estado === "ok" ? `(HTTP ${r.codigo})` : `→ ${r.motivo}`);
  if (r.estado === "ok") {
    const p = await extraerProducto(r.html, r.urlFinal);
    console.log("Extracción:", JSON.stringify(p, null, 2));
    if (p.metodo === "ninguno") {
      console.log("No se encontró precio. Opciones: añadir selectores en worker/selectores.ts o configurar GEMINI_API_KEY.");
    }
  }
}
main().finally(cerrarNavegador);
