// Mide cuántas webs lee bien el scraper, sin tocar la base de datos.
//   npx tsx worker/medir.ts <lista.txt> [redes_verificadas.csv] [salida.json]
// lista.txt: una web por línea (líneas con # son comentarios).
// redes_verificadas.csv: columna "URL" con perfiles comprobados a mano, para medir cuántos encuentra.
import fs from "node:fs";
import { leerPagina } from "./leer";
import { cerrarNavegador } from "./navegador";
import { detectarRedes, extraerProducto } from "./extract";
import { descubrirProductos } from "./descubrir";
import { extraerFicha, unirFichas, type Ficha } from "./ficha";

type Resultado = {
  web: string;
  portada: string; // ok | bloqueado | robots | error
  motivo?: string;
  redes: string[];
  productosEncontrados: number;
  precioLeido: boolean;
  metodo?: string;
  ficha?: Ficha;
  paginaTarifas?: boolean;
};

const [lista, verificadas, salida] = process.argv.slice(2);
if (!lista) {
  console.error("Uso: npx tsx worker/medir.ts <lista.txt> [redes_verificadas.csv] [salida.json]");
  process.exit(1);
}

const normalizar = (u: string) =>
  u.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");

async function medir(web: string): Promise<Resultado> {
  const r = await leerPagina(web);
  if (r.estado !== "ok") return { web, portada: r.estado, motivo: r.motivo, redes: [], productosEncontrados: 0, precioLeido: false };
  const redes = Object.values(detectarRedes(r.html));
  const hall = extraerFicha(r.html, r.urlFinal);
  let ficha = hall.ficha;
  if (hall.paginaContacto && !ficha.telefonos.length && !ficha.emails.length) {
    const c2 = await leerPagina(hall.paginaContacto);
    if (c2.estado === "ok") ficha = unirFichas(ficha, extraerFicha(c2.html, c2.urlFinal).ficha);
  }
  const urls = await descubrirProductos(r.urlFinal, 3, r.html);
  let precioLeido = false;
  let metodo: string | undefined;
  for (const u of urls) {
    const p = await leerPagina(u);
    if (p.estado !== "ok") continue;
    const prod = await extraerProducto(p.html, p.urlFinal);
    metodo = prod.metodo;
    if (prod.precio != null) { precioLeido = true; break; }
  }
  return { web, portada: "ok", redes, productosEncontrados: urls.length, precioLeido, metodo, ficha, paginaTarifas: !!hall.paginaTarifas };
}

async function main() {
  const webs = fs.readFileSync(lista, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const resultados: Resultado[] = [];
  let i = 0;
  // 5 webs a la vez: la pausa de cortesía es por dominio, así que no se molesta a nadie más
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (i < webs.length) {
        const web = webs[i++];
        const r = await medir(web).catch((e) => ({ web, portada: "error", motivo: (e as Error).message, redes: [], productosEncontrados: 0, precioLeido: false }) as Resultado);
        resultados.push(r);
        console.log(`${r.portada.padEnd(9)} ${r.web}${r.motivo ? "  · " + r.motivo : ""}`);
      }
    })
  );

  const ok = resultados.filter((r) => r.portada === "ok");
  const con = (f: (r: Resultado) => boolean) => resultados.filter(f).length;
  console.log("\n══════ RESUMEN ══════");
  console.log(`Webs medidas:               ${resultados.length}`);
  console.log(`Portada leída:              ${ok.length}  (${Math.round((ok.length / resultados.length) * 100)} %)`);
  for (const e of ["bloqueado", "robots", "error"]) console.log(`  ${e}:`.padEnd(28) + con((r) => r.portada === e));
  console.log(`Con alguna red detectada:   ${con((r) => r.redes.length > 0)} de ${ok.length} leídas`);
  console.log(`Con productos en sitemap:   ${con((r) => r.productosEncontrados > 0)}`);
  console.log(`Con precio leído:           ${con((r) => r.precioLeido)}`);
  console.log("── Ficha del negocio (sobre las leídas) ──");
  console.log(`Con descripción:            ${con((r) => !!r.ficha?.descripcion)} de ${ok.length}`);
  console.log(`Con servicios:              ${con((r) => !!r.ficha?.servicios.length)}`);
  console.log(`Con teléfono:               ${con((r) => !!r.ficha?.telefonos.length)}`);
  console.log(`Con email:                  ${con((r) => !!r.ficha?.emails.length)}`);
  console.log(`Con dirección:              ${con((r) => !!r.ficha?.direccion)}`);
  console.log(`Con página de tarifas:      ${con((r) => !!r.paginaTarifas)}`);

  if (verificadas) {
    const filas = fs.readFileSync(verificadas, "utf8").replace(/^﻿/, "").split("\n").slice(1);
    const esperadas = new Set(filas.map((l) => l.split(",")[3]).filter((u) => u?.startsWith("http")).map(normalizar));
    const halladas = new Set(resultados.flatMap((r) => r.redes.map(normalizar)));
    const acertadas = [...esperadas].filter((u) => halladas.has(u)).length;
    console.log(`Redes verificadas halladas: ${acertadas} de ${esperadas.size}  (${Math.round((acertadas / esperadas.size) * 100)} %)`);
  }
  if (salida) fs.writeFileSync(salida, JSON.stringify(resultados, null, 1));
}
main().finally(cerrarNavegador);
