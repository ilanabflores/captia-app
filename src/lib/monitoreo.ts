import { pool } from "./db";
import { cfg } from "../../worker/config";

export type EstadoWorker = {
  ultimoLatido: Date | null;
  ultimoCiclo: number;
  atascado: boolean;
  minutosSinResponder: number | null;
};

// Tabla global sin organización: el worker es un único proceso que sirve a todas las cuentas.
const MARGEN_MIN = Math.max(10, cfg.intervaloMin * 2);

export async function estadoWorker(): Promise<EstadoWorker> {
  const { rows } = await pool.query("SELECT ultimo_latido, ultimo_ciclo_n FROM saas_latido_worker WHERE nombre = 'principal'");
  const fila = rows[0] as { ultimo_latido: Date; ultimo_ciclo_n: number } | undefined;
  if (!fila) return { ultimoLatido: null, ultimoCiclo: 0, atascado: true, minutosSinResponder: null };
  const minutos = Math.round((Date.now() - fila.ultimo_latido.getTime()) / 60000);
  return { ultimoLatido: fila.ultimo_latido, ultimoCiclo: fila.ultimo_ciclo_n, atascado: minutos > MARGEN_MIN, minutosSinResponder: minutos };
}
