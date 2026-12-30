import { fetchPagina, hayBloqueo, type ResultadoFetch } from "./fetcher";
import { llegoVacia, renderizar } from "./navegador";

/** Descarga una página y, si llega vacía y el navegador está activado, la lee con JavaScript ejecutado. */
export async function leerPagina(url: string): Promise<ResultadoFetch> {
  const r = await fetchPagina(url);
  if (r.estado !== "ok" || !llegoVacia(r.html)) return r;
  const html = await renderizar(r.urlFinal);
  if (!html || hayBloqueo(html)) return r;
  return { ...r, html };
}
