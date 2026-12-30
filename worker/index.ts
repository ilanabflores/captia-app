import { cfg } from "./config";
import { ejecutarCiclo } from "./ciclo";
import { pool } from "../src/lib/db";
import { cerrarNavegador } from "./navegador";

let parar = false;
process.on("SIGTERM", () => (parar = true));
process.on("SIGINT", () => (parar = true));

// Tabla global (sin organización, sin RLS): aquí vive señal de que el worker sigue vivo y trabajando.
// Si deja de actualizarse, es que el proceso se colgó o murió, aunque los logs ya no se estén mirando.
async function latir(ciclos: number) {
  try {
    await pool.query(
      `INSERT INTO saas_latido_worker (nombre, ultimo_latido, ultimo_ciclo_n) VALUES ('principal', now(), $1)
       ON CONFLICT (nombre) DO UPDATE SET ultimo_latido = now(), ultimo_ciclo_n = $1, actualizado_en = now()`,
      [ciclos]
    );
  } catch (e) {
    console.error("[worker] no se pudo guardar el latido:", (e as Error).message);
  }
}

async function main() {
  console.log(`[worker] arrancado · ciclo cada ${cfg.intervaloMin} min · retardo por dominio ${cfg.retardoMs} ms`);
  let ciclos = 0;
  await latir(ciclos); // señal inmediata al arrancar, sin esperar al primer ciclo completo
  while (!parar) {
    try {
      const n = await ejecutarCiclo();
      console.log(`[worker] ciclo terminado · ${n} fuentes procesadas`);
    } catch (e) {
      console.error("[worker] error en el ciclo:", (e as Error).message);
    }
    ciclos++;
    await latir(ciclos);
    for (let s = 0; s < cfg.intervaloMin * 60 && !parar; s++) await new Promise((r) => setTimeout(r, 1000));
  }
  await cerrarNavegador();
  await pool.end();
}
main();
