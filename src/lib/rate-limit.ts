// Limitador en memoria (suficiente para 1 instancia). Con varias instancias, pasar a Redis.
const intentos = new Map<string, { n: number; reset: number }>();

export function limitar(clave: string, max = 10, ventanaMs = 15 * 60 * 1000): boolean {
  const ahora = Date.now();
  const e = intentos.get(clave);
  if (!e || e.reset < ahora) {
    intentos.set(clave, { n: 1, reset: ahora + ventanaMs });
    return true;
  }
  e.n += 1;
  return e.n <= max;
}
