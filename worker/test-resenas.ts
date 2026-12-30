// Pruebas de las reseñas de Google contra un Google simulado (no usa la API real ni necesita clave ni base de datos):
// npx tsx worker/test-resenas.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { aCsv } from "../src/lib/csv";
import { ErrorBusqueda } from "../src/lib/places";
import { aResena, buscarConResenas, resenasDeLugar, urlBase } from "../src/lib/resenas";
import { filasResenas, type LugarConResenas } from "../src/lib/resenas-tipos";

let fallos = 0;
const prueba = async (n: string, f: () => Promise<void> | void) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };

type Visita = { method: string; url: string; headers: http.IncomingHttpHeaders; body: any };
const visitas: Visita[] = [];
let respuesta: { status: number; json?: unknown } = { status: 200, json: {} };
const google = http.createServer((rq, rs) => {
  let b = "";
  rq.on("data", (d) => (b += d));
  rq.on("end", () => {
    visitas.push({ method: rq.method!, url: rq.url!, headers: rq.headers, body: b ? JSON.parse(b) : null });
    rs.writeHead(respuesta.status, { "content-type": "application/json" }).end(JSON.stringify(respuesta.json ?? {}));
  });
});

const resena = (i: number, extra: Record<string, unknown> = {}) => ({
  rating: 5, text: { text: `Muy bien ${i}`, languageCode: "es" }, originalText: { text: `Muy bien ${i}`, languageCode: "es" },
  relativePublishTimeDescription: "hace 2 semanas", publishTime: "2026-12-01T10:00:00Z", googleMapsUri: `https://maps.google.com/?review=${i}`,
  authorAttribution: { displayName: `Autor ${i}`, uri: `https://www.google.com/maps/contrib/${i}` }, ...extra,
});

async function main() {
  await new Promise<void>((ok) => google.listen(0, "127.0.0.1", ok));
  process.env.GOOGLE_PLACES_BASE_URL = `http://127.0.0.1:${(google.address() as { port: number }).port}`;

  await prueba("petición: POST a searchText con clave, máscara de campos con reseñas, idioma y tamaño de página", async () => {
    visitas.length = 0;
    respuesta = { status: 200, json: { places: [] } };
    await buscarConResenas("  Hola Coffee Madrid ", "CLAVE-X", 3);
    const v = visitas[0];
    assert.equal(v.method, "POST");
    assert.equal(v.url, "/v1/places:searchText");
    assert.equal(v.headers["x-goog-api-key"], "CLAVE-X");
    assert.match(String(v.headers["x-goog-fieldmask"]), /places\.reviews/);
    assert.match(String(v.headers["x-goog-fieldmask"]), /places\.rating/);
    assert.deepEqual(v.body, { textQuery: "Hola Coffee Madrid", languageCode: "es", pageSize: 3 });
  });

  await prueba("tamaño: se limita a 1-20 y un valor raro usa el de por defecto; consulta vacía no llama a Google", async () => {
    visitas.length = 0;
    await buscarConResenas("a b", "K", 99);
    await buscarConResenas("a b", "K", 0);
    await buscarConResenas("a b", "K", -5);
    await buscarConResenas("a b", "K", Number.NaN);
    assert.deepEqual(visitas.map((v) => v.body.pageSize), [20, 5, 1, 5]);
    visitas.length = 0;
    await assert.rejects(buscarConResenas(" ", "K"), (e) => e instanceof ErrorBusqueda);
    await assert.rejects(buscarConResenas("x".repeat(201), "K"), ErrorBusqueda);
    assert.equal(visitas.length, 0);
  });

  await prueba("mapeo: lugar con reseñas, tope de 5, texto traducido y original, fecha ISO", async () => {
    respuesta = { status: 200, json: { places: [{
      id: "ChIJabc", displayName: { text: "Hola Coffee" }, formattedAddress: "Calle X 1, Madrid", rating: 4.6, userRatingCount: 1234, googleMapsUri: "https://maps.google.com/?cid=1",
      reviews: [1, 2, 3, 4, 5, 6, 7].map((i) => resena(i)).map((r, i) => (i === 0 ? { ...r, text: { text: "Great coffee", languageCode: "en" }, originalText: { text: "Buen café", languageCode: "es" } } : r)),
    }] } };
    const [l] = await buscarConResenas("hola", "K");
    assert.deepEqual([l.id, l.nombre, l.estrellas, l.total, l.maps], ["ChIJabc", "Hola Coffee", 4.6, 1234, "https://maps.google.com/?cid=1"]);
    assert.equal(l.resenas.length, 5, "máximo 5 reseñas aunque lleguen más");
    assert.deepEqual([l.resenas[0].texto, l.resenas[0].textoOriginal, l.resenas[0].idiomaOriginal], ["Great coffee", "Buen café", "es"]);
    assert.equal(l.resenas[1].textoOriginal, null, "si el original es igual no se repite");
    assert.equal(l.resenas[0].fecha, "2026-12-01T10:00:00.000Z");
    assert.equal(l.resenas[0].hace, "hace 2 semanas");
  });

  await prueba("datos raros: sin id se descarta, sin reseñas, estrellas fuera de rango, autor ausente, fecha inválida", async () => {
    respuesta = { status: 200, json: { places: [{ displayName: { text: "Sin id" } }, { id: "ChIJsinresenas1" }, { id: "ChIJrara000001", reviews: [{ rating: 9, authorAttribution: {}, publishTime: "no es fecha" }, { rating: 0, text: { text: "x" } }, {}] }] } };
    const l = await buscarConResenas("x y", "K");
    assert.equal(l.length, 2);
    assert.deepEqual([l[0].nombre, l[0].estrellas, l[0].total, l[0].resenas], ["Sin nombre", null, null, []]);
    const [a, b, c] = l[1].resenas;
    assert.deepEqual([a.estrellas, a.autor, a.fecha, a.texto], [null, "Usuario de Google", null, ""]);
    assert.equal(b.estrellas, null);
    assert.equal(c.autor, "Usuario de Google");
  });

  await prueba("seguridad: solo se aceptan enlaces https (nada de javascript:, data: ni http:)", () => {
    const r = aResena({ authorAttribution: { displayName: "A", uri: "javascript:alert(1)" }, googleMapsUri: "data:text/html,<script>1</script>" });
    assert.deepEqual([r.autorUrl, r.url], [null, null]);
    assert.equal(aResena({ authorAttribution: { uri: "http://inseguro.es/x" } }).autorUrl, null);
    assert.equal(aResena({ authorAttribution: { uri: "https://www.google.com/maps/contrib/1" } }).autorUrl, "https://www.google.com/maps/contrib/1");
  });

  await prueba("errores de Google: cada estado da un mensaje que dice qué hacer, y sin conexión también", async () => {
    for (const [status, re] of [[400, /clave/i], [401, /clave/i], [403, /Places API/], [429, /límite/], [500, /error \(500\)/], [503, /error \(503\)/]] as const) {
      respuesta = { status, json: { error: "x" } };
      await assert.rejects(buscarConResenas("hola", "K"), (e: Error) => e instanceof ErrorBusqueda && re.test(e.message), String(status));
    }
    process.env.GOOGLE_PLACES_BASE_URL = "http://127.0.0.1:1";
    await assert.rejects(buscarConResenas("hola", "K"), /No se pudo conectar/);
    process.env.GOOGLE_PLACES_BASE_URL = `http://127.0.0.1:${(google.address() as { port: number }).port}`;
  });

  await prueba("place id: GET con el id codificado y sin prefijo «places.» en la máscara; ids malformados no llegan a Google", async () => {
    visitas.length = 0;
    respuesta = { status: 200, json: { id: "ChIJabcdefghij", displayName: { text: "X" }, reviews: [resena(1)] } };
    const l = await resenasDeLugar("ChIJabcdefghij", "K");
    assert.equal(visitas[0].method, "GET");
    assert.equal(visitas[0].url, "/v1/places/ChIJabcdefghij?languageCode=es");
    assert.equal(String(visitas[0].headers["x-goog-fieldmask"]).includes("places."), false);
    assert.match(String(visitas[0].headers["x-goog-fieldmask"]), /reviews/);
    assert.equal(l.resenas.length, 1);
    visitas.length = 0;
    for (const malo of ["../../etc/passwd", "corto", "a b c d e f g h i j", "id?x=1&y=2####", "é".repeat(12), ""]) await assert.rejects(resenasDeLugar(malo, "K"), /formato/, malo);
    assert.equal(visitas.length, 0);
    respuesta = { status: 404, json: {} };
    await assert.rejects(resenasDeLugar("ChIJnoexiste00", "K"), /no encontró/);
    respuesta = { status: 200, json: {} };
    await assert.rejects(resenasDeLugar("ChIJvacio00000", "K"), /no devolvió/);
  });

  await prueba("producción: la URL de pruebas se ignora (la clave nunca se envía a otro sitio)", () => {
    const antes = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    assert.equal(urlBase(), "https://places.googleapis.com");
    (process.env as Record<string, string | undefined>).NODE_ENV = antes;
    assert.match(urlBase(), /^http:\/\/127\.0\.0\.1:/);
  });

  await prueba("CSV: una fila por reseña, lugares sin reseñas con su fila, y las fórmulas se neutralizan", () => {
    const lugares: LugarConResenas[] = [
      { id: "1", nombre: "Bar =CMD()", direccion: "Calle; X", estrellas: 4.5, total: 10, maps: "https://m/1", resenas: [
        { autor: "Ana", autorUrl: "https://a", estrellas: 5, texto: 'Dice "genial"\ny vuelve', textoOriginal: null, idiomaOriginal: null, fecha: "2026-12-01T10:00:00.000Z", hace: "hace 1 mes", url: "https://r/1" },
        { autor: "@Bob", autorUrl: null, estrellas: null, texto: "=HYPERLINK(\"http://malo\")", textoOriginal: null, idiomaOriginal: null, fecha: null, hace: "hace 2 meses", url: null },
      ] },
      { id: "2", nombre: "Sin reseñas", direccion: null, estrellas: null, total: null, maps: null, resenas: [] },
    ];
    const f = filasResenas(lugares);
    assert.equal(f.length, 4);
    assert.equal(f[1][7], "2026-12-01");
    assert.equal(f[2][7], "hace 2 meses");
    const csv = aCsv(f);
    assert.ok(csv.includes("'=HYPERLINK"), "la fórmula queda neutralizada");
    assert.ok(csv.includes("'=CMD()") || csv.includes("'Bar =CMD()") || csv.includes("Bar =CMD()"), "el nombre no empieza por =, no necesita comilla");
    assert.ok(csv.includes('"Dice ""genial""\ny vuelve"'), "comillas y saltos de línea escapados");
    assert.ok(csv.includes("'@Bob"), "@ al inicio neutralizado");
  });

  await prueba("condiciones de Google: ningún código de reseñas toca la base de datos (no se pueden guardar)", () => {
    const raiz = path.resolve(__dirname, "..");
    const archivos = ["src/lib/resenas.ts", "src/lib/resenas-tipos.ts", "src/app/api/v1/resenas/route.ts", "src/app/dashboard/plataforma/resenas/FormResenas.tsx", "src/app/dashboard/plataforma/resenas/page.tsx"];
    for (const a of archivos) {
      const t = fs.readFileSync(path.join(raiz, a), "utf8").replace(/\/\/.*$/gm, "");
      assert.equal(/lib\/db|withOrg|pool\.|INSERT|UPDATE |saas_dataset|crearRun/.test(t), false, `${a} no debe escribir en base de datos`);
    }
    const acciones = fs.readFileSync(path.join(raiz, "src/app/dashboard/plataforma/acciones.ts"), "utf8");
    const bloque = acciones.slice(acciones.indexOf("export async function buscarResenas"), acciones.indexOf("export async function accionWebhook"));
    assert.equal(/withOrg|pool\.|INSERT|crearRun/.test(bloque), false, "la acción de reseñas no guarda nada");
  });

  google.close();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
