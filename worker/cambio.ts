// Convierte "el contenido cambió" en un insight legible: qué frase se añadió o se quitó de verdad.
// Sin IA ni servicios externos: solo compara el texto ya leído de la página, antes y ahora.

const PALABRAS_CLAVE = /(%|€|\$|oferta|descuento|rebaja|promoci[oó]n|gratis|nuevo|nueva|lanzamiento|precio|desde)/i;

function frases(texto: string): string[] {
  return texto
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12 && s.length <= 220);
}

function masInteresante(candidatas: string[]): string | null {
  if (!candidatas.length) return null;
  const conClave = candidatas.filter((s) => PALABRAS_CLAVE.test(s));
  const elegida = (conClave.length ? conClave : candidatas).sort((a, b) => b.length - a.length)[0];
  return elegida.length > 140 ? elegida.slice(0, 137) + "…" : elegida;
}

/** Compara el texto anterior y el actual de una página y devuelve una frase que explica el cambio. */
export function resumirCambio(antes: string, despues: string): string {
  const fAntes = new Set(frases(antes).map((s) => s.toLowerCase()));
  const fDespues = frases(despues);
  const añadidas = fDespues.filter((s) => !fAntes.has(s.toLowerCase()));
  const fDespuesSet = new Set(fDespues.map((s) => s.toLowerCase()));
  const quitadas = frases(antes).filter((s) => !fDespuesSet.has(s.toLowerCase()));

  const nueva = masInteresante(añadidas);
  const vieja = masInteresante(quitadas);

  if (nueva && vieja) return `Cambió el contenido de la página: ahora dice «${nueva}» (antes decía «${vieja}»)`;
  if (nueva) return `Se añadió contenido nuevo en la página: «${nueva}»`;
  if (vieja) return `Se quitó contenido de la página: «${vieja}»`;
  return "El contenido de la página ha cambiado";
}
