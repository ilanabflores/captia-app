// Selectores CSS por tienda. Se usan cuando la página no trae datos estructurados (JSON-LD / meta).
// Para añadir una tienda: abre un producto, inspecciona el nombre/precio/valoración
// y apunta aquí los selectores. La clave es el dominio (sin "www.").
export type Selectores = {
  nombre: string;
  precio: string;
  valoracion?: string;
  resenas?: string;
};

export const SELECTORES: Record<string, Selectores> = {
  // Tienda de práctica pensada para aprender scraping
  "books.toscrape.com": { nombre: "h1", precio: ".price_color" },
  // Dominio usado en las pruebas automáticas
  "127.0.0.1": { nombre: "h1.titulo", precio: ".precio", valoracion: ".valoracion", resenas: ".resenas" },
  // elcorteingles.es y amazon.es: añádelos tras inspeccionar una página real de producto.
  // Normalmente basta con los datos estructurados (JSON-LD), que el extractor lee primero.
};

export function selectoresPara(host: string): Selectores | undefined {
  const h = host.replace(/^www\./, "");
  const clave = Object.keys(SELECTORES).find((k) => h === k || h.endsWith("." + k));
  return clave ? SELECTORES[clave] : undefined;
}
