import type { EstadoWorker } from "@/lib/monitoreo";

/** Aviso dentro de la app si el worker lleva más de lo esperado sin dar señales de vida. */
export function AvisoWorker({ estado }: { estado: EstadoWorker }) {
  if (!estado.atascado) return null;
  const mensaje =
    estado.ultimoLatido === null
      ? "El proceso que lee las webs de tus competidores (el worker) nunca se ha puesto en marcha en este servidor."
      : `El proceso que lee las webs de tus competidores (el worker) lleva ${estado.minutosSinResponder} minutos sin dar señales de vida. Puede que se haya caído.`;
  return (
    <div className="aviso-worker" role="alert">
      ⚠ {mensaje} Revisa el proceso o reinícialo; mientras tanto, las empresas no se están leyendo.
    </div>
  );
}
