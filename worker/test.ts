// Pruebas del scraper contra un servidor local falso. Uso: PERMITIR_HOSTS_PRIVADOS=1 SCRAPER_RETARDO_MS=0 npm test
import http from "node:http";
import assert from "node:assert/strict";

process.env.PERMITIR_HOSTS_PRIVADOS = "1";
process.env.SCRAPER_RETARDO_MS = "0";

const PAGINAS: Record<string, { status: number; tipo?: string; cuerpo: string }> = {
  "/robots.txt": { status: 200, tipo: "text/plain", cuerpo: "User-agent: *\nDisallow: /privado\n" },
  "/jsonld": {
    status: 200,
    cuerpo: `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Cafetera Express X","offers":{"@type":"Offer","price":"1.299,00","priceCurrency":"EUR"},"aggregateRating":{"ratingValue":"4.5","reviewCount":"312"}}</script></head><body><h1>Cafetera</h1></body></html>`,
  },
  "/graph": {
    status: 200,
    cuerpo: `<html><head><script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Product","Thing"],"name":"Tostadora","offers":[{"price":29.9,"priceCurrency":"EUR"}]}]}</script></head><body></body></html>`,
  },
  "/meta": {
    status: 200,
    cuerpo: `<html><head><meta property="og:title" content="Plancha Vapor"><meta property="product:price:amount" content="45.50"></head><body></body></html>`,
  },
  "/selectores": {
    status: 200,
    cuerpo: `<html><body><h1 class="titulo">Batidora Pro</h1><span class="precio">89,90 €</span><span class="valoracion">4,2</span><span class="resenas">87</span></body></html>`,
  },
  "/sinprecio": { status: 200, cuerpo: `<html><body><h1>Página sin producto</h1></body></html>` },
  "/bloqueo403": { status: 403, cuerpo: "Forbidden" },
  "/captcha": { status: 200, cuerpo: `<html><body><h1>Robot Check</h1><p>Introduce los caracteres que ves</p></body></html>` },
  "/privado": { status: 200, cuerpo: `<html><body>secreto</body></html>` },
};

const servidor = http.createServer((req, res) => {
  const p = PAGINAS[req.url ?? ""];
  if (!p) {
    res.writeHead(404).end("no existe");
    return;
  }
  res.writeHead(p.status, { "Content-Type": p.tipo ?? "text/html; charset=utf-8" }).end(p.cuerpo);
});

// Servidor cuyo robots.txt redirige, como hacen muchas webs (http→https, dominio→www)
const servidorRedir = http.createServer((req, res) => {
  if (req.url === "/robots.txt") return void res.writeHead(301, { Location: "/reglas-reales.txt" }).end();
  if (req.url === "/reglas-reales.txt") return void res.writeHead(200, { "Content-Type": "text/plain" }).end("User-agent: *\nDisallow: /privado\n");
  res.writeHead(200, { "Content-Type": "text/html" }).end("<html><body>hola</body></html>");
});

async function main() {
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => servidorRedir.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const { fetchPagina } = await import("./fetcher");
  const { extraerProducto, parsePrecio, detectarRedes } = await import("./extract");

  // Redes sociales enlazadas desde la web
  assert.deepEqual(
    detectarRedes(`<a href="https://www.instagram.com/cafe?utm=1">ig</a><a href="https://twitter.com/cafe">x</a>
      <a href="https://www.facebook.com/sharer/sharer.php?u=a">compartir</a><a href="https://netflix.com/cafe">no</a><a href="/contacto">c</a>`),
    { instagram: "https://www.instagram.com/cafe", x: "https://twitter.com/cafe" }
  );

  // parsePrecio
  assert.equal(parsePrecio("89,90 €"), 89.9);
  assert.equal(parsePrecio("1.299,00"), 1299);
  assert.equal(parsePrecio("€89.90"), 89.9);
  assert.equal(parsePrecio("1,299.50"), 1299.5);
  assert.equal(parsePrecio("1.299"), 1299);
  assert.equal(parsePrecio("sin precio"), undefined);

  assert.deepEqual(
    detectarRedes(`<a href="https://maps.app.goo.gl/AbC123">dónde estamos</a><a href="https://www.google.com/search?q=cafe">buscar</a>`),
    { google: "https://maps.app.goo.gl/AbC123" }
  );

  assert.deepEqual(
    detectarRedes(`<script type="application/ld+json">{"@type":"Organization","sameAs":["https://www.linkedin.com/company/acme/","https://www.facebook.com/acme"]}</script>`),
    { facebook: "https://www.facebook.com/acme", linkedin: "https://www.linkedin.com/company/acme" }
  );

  const { extraerFicha, fichaVacia } = await import("./ficha");
  // Casos reales que daban datos incorrectos (medición de precisión)
  assert.deepEqual(
    detectarRedes(`<a href="https://www.instagram.com/p/ABC123">post</a><a href="https://www.youtube.com/embed/xyz">v</a><a href="https://www.youtube.com/playlist?list=1">l</a>
      <div class="swiper-slide"><a href="https://www.instagram.com/proveedor_ajeno/"><img></a></div>
      <footer><a href="https://www.instagram.com/mi_negocio/">ig</a></footer>
      <a href="https://www.google.com/maps/contrib/123/reviews">r</a><a href="https://www.google.com/maps/@40.4,-3.7,3a/data=1">sv</a>`),
    { instagram: "https://www.instagram.com/mi_negocio" }
  );
  assert.deepEqual(
    detectarRedes(`<a href="https://www.instagram.com/del_footer/">a</a><script type="application/ld+json">{"@type":"Organization","sameAs":["https://www.instagram.com/oficial"]}</script>`),
    { instagram: "https://www.instagram.com/oficial" }
  );
  const sucio = extraerFicha(
    `<body><p><b>info@mi-web.com</b><span>opiniones</span></p><p>usuario@dominio.com contacto@ejemplo.com</p><a href="tel:+34942791">cortado</a><footer>Llama al 915 59 43 00 y al 12 34</footer></body>`,
    "https://mi-web.com/"
  ).ficha;
  assert.deepEqual(sucio.emails, ["info@mi-web.com"]);
  assert.deepEqual(sucio.telefonos, ["915594300"]);
  // Un teléfono extranjero (+62 …) no se convierte en uno español recortándole el prefijo
  assert.deepEqual(extraerFicha(`<footer>Soporte +62 859-3101-0170</footer>`, "https://x.es/").ficha.telefonos, []);

  // CSV para Excel: tildes (BOM), comillas, «;» y sin fórmulas ejecutables
  const { aCsv } = await import("../src/lib/csv");
  const csv = aCsv([["Empresa", "Nota"], ["Café; \"Sol\"", "=HYPERLINK(\"http://x\")"], ["+34 910 55 86 61", "-2+3"]]);
  assert.ok(csv.startsWith("\uFEFFEmpresa;Nota"));
  assert.ok(csv.includes('"Café; ""Sol"""'));
  assert.ok(csv.includes("'=HYPERLINK") && csv.includes("'-2+3"), "las fórmulas se neutralizan");
  assert.ok(csv.includes("+34 910 55 86 61") && !csv.includes("'+34"), "los teléfonos no se tocan");

  // Texto estable: «relacionados» y carruseles no cuentan, pero un contenedor que envuelve toda la página sí
  const { textoLimpio } = await import("./extract");
  const pagina = (rel: string) => `<html><body><main><h1>Desayuno Fresh</h1><p>Zumo, bollería y fruta para ocho personas.</p></main><div class="productos-relacionados">${rel}</div></body></html>`;
  assert.equal(textoLimpio(pagina("Desayuno Sunrise 8,55 €")), textoLimpio(pagina("Pack Smile 340,00 €")), "los relacionados que rotan no cambian el texto");
  assert.ok(textoLimpio(`<body><div class="slider-wrap"><h1>Hola</h1><p>Texto largo de la página que no debe borrarse entero.</p></div></body>`).includes("Texto largo"), "un contenedor que envuelve todo no se borra");

  // Ficha del negocio
  const h = extraerFicha(
    `<html><head><meta name="description" content="Agencia de marketing digital especializada en pymes de Madrid"></head><body>
     <header><a href="tel:+34 910 000 111">Llámanos</a></header>
     <a href="/servicios/seo-local">SEO local</a><a href="/servicios/publicidad-en-google">Publicidad en Google</a><a href="/servicios">Servicios</a>
     <a href="/tarifas">Tarifas</a><a href="/contacto">Contacto</a>
     <footer>Escríbenos a hola@agencia-ejemplo.es · Calle Mayor 1, Madrid · logo@2x.png</footer>
     <script type="application/ld+json">{"@type":"LocalBusiness","address":{"streetAddress":"Calle Mayor 1","postalCode":"28013","addressLocality":"Madrid"}}</script>
     </body></html>`,
    "https://agencia-ejemplo.es/"
  );
  assert.equal(h.ficha.descripcion, "Agencia de marketing digital especializada en pymes de Madrid");
  assert.deepEqual(h.ficha.servicios, ["SEO local", "Publicidad en Google"]);
  assert.deepEqual(h.ficha.telefonos, ["+34910000111"]);
  assert.deepEqual(h.ficha.emails, ["hola@agencia-ejemplo.es"]);
  assert.equal(h.ficha.direccion, "Calle Mayor 1, 28013, Madrid");
  assert.equal(h.paginaTarifas, "https://agencia-ejemplo.es/tarifas");
  assert.equal(h.paginaContacto, "https://agencia-ejemplo.es/contacto");
  assert.deepEqual(extraerFicha(`<a href="tel:+34910882525">a</a><footer>Tel 910 88 25 25</footer>`, "https://x.es/").ficha.telefonos, ["+34910882525"]);
  assert.ok(fichaVacia(extraerFicha("<html><body>nada</body></html>", "https://x.es/").ficha));
  // Webs reales con un enlace tel:/mailto: mal codificado (p. ej. un "%" suelto) no deben tirar la lectura abajo
  assert.deepEqual(extraerFicha(`<a href="tel:%zz">Llamar</a><a href="mailto:%zz@x.es">Escribir</a>`, "https://x.es/").ficha.telefonos, []);

  const leer = async (ruta: string) => {
    const r = await fetchPagina(base + ruta);
    return r.estado === "ok" ? { r, p: await extraerProducto(r.html, r.urlFinal) } : { r, p: null };
  };

  let t = await leer("/jsonld");
  assert.equal(t.p?.metodo, "json-ld");
  assert.equal(t.p?.nombre, "Cafetera Express X");
  assert.equal(t.p?.precio, 1299);
  assert.equal(t.p?.valoracion, 4.5);
  assert.equal(t.p?.resenas, 312);

  t = await leer("/graph");
  assert.equal(t.p?.metodo, "json-ld");
  assert.equal(t.p?.precio, 29.9);

  t = await leer("/meta");
  assert.equal(t.p?.metodo, "meta");
  assert.equal(t.p?.precio, 45.5);

  t = await leer("/selectores");
  assert.equal(t.p?.metodo, "selectores");
  assert.equal(t.p?.nombre, "Batidora Pro");
  assert.equal(t.p?.precio, 89.9);
  assert.equal(t.p?.resenas, 87);

  t = await leer("/sinprecio");
  assert.equal(t.p?.metodo, "ninguno");

  // Comportamientos de cortesía y detección de bloqueo (sin intentar esquivarlo)
  assert.equal((await leer("/bloqueo403")).r.estado, "bloqueado");
  assert.equal((await leer("/captcha")).r.estado, "bloqueado");
  assert.equal((await leer("/privado")).r.estado, "robots");
  assert.equal((await leer("/noexiste")).r.estado, "error");

  // robots.txt con redirección: se sigue, se respeta lo que dice y la web se lee
  const baseRedir = `http://127.0.0.1:${(servidorRedir.address() as { port: number }).port}`;
  assert.equal((await fetchPagina(baseRedir + "/")).estado, "ok");
  assert.equal((await fetchPagina(baseRedir + "/privado")).estado, "robots");

  // Protección SSRF: sin el modo de pruebas, localhost se rechaza
  process.env.PERMITIR_HOSTS_PRIVADOS = "0";
  const { validarUrlPublica } = await import("../src/lib/url-guard");
  await assert.rejects(validarUrlPublica("http://127.0.0.1:80/"));
  await assert.rejects(validarUrlPublica("http://169.254.169.254/latest/meta-data"));
  await assert.rejects(validarUrlPublica("file:///etc/passwd"));

  // Insight de cambio de contenido: debe nombrar lo que cambió, no solo decir "cambió"
  const { resumirCambio } = await import("./cambio");
  const antes = "Bienvenido a nuestra tienda. Envíos gratis a toda España. Horario de 9 a 20h.";
  const despues = "Bienvenido a nuestra tienda. 20% de descuento en toda la web hasta el domingo. Horario de 9 a 20h.";
  const insight = resumirCambio(antes, despues);
  assert.match(insight, /descuento/i);
  assert.equal(resumirCambio("", ""), "El contenido de la página ha cambiado");

  console.log("✓ Todas las pruebas del scraper pasan");
  servidor.close();
  servidorRedir.close();
}
main().catch((e) => {
  console.error("✗ Fallo:", e);
  servidor.close();
  process.exit(1);
});
