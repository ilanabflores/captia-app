// Partes de las reseñas de Google que no dependen del servidor (se usan también en el navegador).
export const ATRIBUCION_GOOGLE = "Reseñas de Google Maps. Cada reseña pertenece a su autor y a Google; se muestran en vivo y no se almacenan.";
/** Google devuelve como máximo 5 reseñas por lugar (las «más relevantes»): no hay forma oficial de pedir todas. */
export const MAX_RESENAS_POR_LUGAR = 5;

export type Resena = {
  autor: string;
  autorUrl: string | null;
  estrellas: number | null;
  texto: string;
  textoOriginal: string | null;
  idiomaOriginal: string | null;
  fecha: string | null;
  hace: string | null;
  url: string | null;
};

export type LugarConResenas = {
  id: string;
  nombre: string;
  direccion: string | null;
  estrellas: number | null;
  total: number | null;
  maps: string | null;
  resenas: Resena[];
};

/** Aplana lugares y reseñas a filas de CSV (una fila por reseña; los lugares sin reseñas salen con una fila vacía). */
export function filasResenas(lugares: LugarConResenas[]): (string | number | null)[][] {
  const filas: (string | number | null)[][] = [["Negocio", "Dirección", "Valoración Google", "Nº reseñas Google", "Autor", "Estrellas", "Reseña", "Fecha", "Enlace de la reseña", "Enlace del autor"]];
  for (const l of lugares) {
    if (!l.resenas.length) filas.push([l.nombre, l.direccion, l.estrellas, l.total, null, null, null, null, l.maps, null]);
    for (const r of l.resenas) filas.push([l.nombre, l.direccion, l.estrellas, l.total, r.autor, r.estrellas, r.texto, r.fecha?.slice(0, 10) ?? r.hace, r.url, r.autorUrl]);
  }
  return filas;
}
