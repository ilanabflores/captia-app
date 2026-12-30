// Chequeo de salud del contenedor Worker: reutiliza la misma lógica que ya muestra el aviso
// amarillo en la app (ver src/lib/monitoreo.ts) para que Docker/EasyPanel reinicien el servicio
// solo si el worker se queda colgado, igual que ya hace el servicio App con /api/health.
// Uso: npx tsx worker/salud.ts (sale con código 0 si está sano, 1 si no)
import { estadoWorker } from "../src/lib/monitoreo";
import { pool } from "../src/lib/db";

estadoWorker()
  .then(async (e) => {
    console.log(e.atascado ? `✗ worker atascado (${e.minutosSinResponder ?? "sin latido"} min)` : `✓ worker sano (hace ${e.minutosSinResponder} min)`);
    await pool.end();
    process.exit(e.atascado ? 1 : 0);
  })
  .catch(async (err) => {
    console.error("✗ no se pudo comprobar la salud:", err.message);
    await pool.end().catch(() => {});
    process.exit(1);
  });
