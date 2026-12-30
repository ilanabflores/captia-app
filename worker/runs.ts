// Ejecutor de runs de la plataforma: toma los QUEUED de cada organización, los lanza (hasta N a la vez)
// y dispara las programaciones. Uso: npm run runs
import { pool, withOrg } from "../src/lib/db";
import { dispararProgramaciones, ejecutarRun, type Run } from "../src/lib/plataforma";
import { entregar, reclamarEnvios } from "../src/lib/webhooks";
import { refrescarTodasLasRedes } from "../src/lib/seguimiento";
import { cerrarNavegador } from "./navegador";

const SIMULTANEOS = Number(process.env.RUNS_SIMULTANEOS ?? 3);
let parar = false;
process.on("SIGTERM", () => (parar = true));
process.on("SIGINT", () => (parar = true));
const enMarcha = new Set<Promise<void>>();

async function reclamar(orgId: string): Promise<Run | null> {
  // FOR UPDATE SKIP LOCKED: si hay dos workers, cada run lo toma solo uno
  return withOrg(orgId, async (c) =>
    ((await c.query(
      `UPDATE saas_runs SET estado='RUNNING', inicio=now()
       WHERE id = (SELECT id FROM saas_runs WHERE estado='QUEUED' ORDER BY creado_en LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`
    )).rows[0] as Run | undefined) ?? null
  );
}

async function main() {
  console.log(`[runs] arrancado · ${SIMULTANEOS} runs a la vez`);
  let ultimaProg = 0;
  let ultimasRedes = 0;
  while (!parar) {
    try {
      const orgs = (await pool.query("SELECT id FROM saas_organizaciones")).rows.map((r) => r.id as string);
      if (Date.now() - ultimaProg > 60_000) {
        ultimaProg = Date.now();
        for (const o of orgs) await dispararProgramaciones(o);
      }
      // Redes de los competidores vigilados (APIs oficiales; solo si hay claves): cada 6 horas, sin bloquear el resto
      if (Date.now() - ultimasRedes > 6 * 3_600_000) {
        ultimasRedes = Date.now();
        refrescarTodasLasRedes().then((n) => n && console.log(`[runs] redes refrescadas: ${n} competidores`)).catch((e) => console.error("[runs] redes:", (e as Error).message));
      }
      for (const o of orgs) {
        // Webhooks pendientes: hasta 10 a la vez por organización
        const envios = await reclamarEnvios(o);
        if (envios.length) await Promise.allSettled(envios.map((e) => entregar(o, e)));
        while (enMarcha.size < SIMULTANEOS && !parar) {
          const run = await reclamar(o);
          if (!run) break;
          console.log(`[runs] ${run.actor} ${run.id}`);
          const p: Promise<void> = ejecutarRun(o, run).finally(() => enMarcha.delete(p));
          enMarcha.add(p);
        }
      }
    } catch (e) {
      console.error("[runs] error:", (e as Error).message);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  await Promise.allSettled(enMarcha);
  await cerrarNavegador();
  await pool.end();
}
main();
