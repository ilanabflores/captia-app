/**
 * Lector de CSV en streaming (sin cargar el fichero entero): separador configurable, comillas con "" escapadas,
 * saltos de línea dentro de comillas, BOM, \r\n y fichero sin salto final. Recibe trozos de bytes o de texto.
 */
export async function* filasCsv(fuente: AsyncIterable<Uint8Array | string>, sep = ";"): AsyncGenerator<string[]> {
  const dec = new TextDecoder("utf-8");
  let campo = "";
  let fila: string[] = [];
  let enComillas = false;
  let comillaPendiente = false; // vimos «"» dentro de comillas: puede ser cierre o un «""» escapado
  let ultimoFueCR = false;
  let primero = true;

  for await (const trozo of fuente) {
    let t = typeof trozo === "string" ? trozo : dec.decode(trozo, { stream: true });
    if (primero && t.length) {
      t = t.replace(/^﻿/, "");
      primero = false;
    }
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (comillaPendiente) {
        comillaPendiente = false;
        if (c === '"') {
          campo += '"';
          continue;
        }
        enComillas = false; // era el cierre: este carácter se procesa como normal
      }
      if (enComillas) {
        if (c === '"') comillaPendiente = true;
        else campo += c;
        continue;
      }
      if (c === '"') {
        enComillas = true;
        continue;
      }
      if (c === sep) {
        fila.push(campo);
        campo = "";
        ultimoFueCR = false;
        continue;
      }
      if (c === "\n" && ultimoFueCR) {
        ultimoFueCR = false; // segunda mitad de un \r\n ya contado
        continue;
      }
      if (c === "\n" || c === "\r") {
        ultimoFueCR = c === "\r";
        if (fila.length === 0 && campo === "") continue; // línea vacía
        fila.push(campo);
        campo = "";
        const lista = fila;
        fila = [];
        yield lista;
        continue;
      }
      ultimoFueCR = false;
      campo += c;
    }
  }
  if (fila.length || campo) {
    fila.push(campo);
    yield fila;
  }
}
