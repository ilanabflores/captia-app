// Pruebas del enriquecimiento. Necesita base de pruebas y servidores locales permitidos:
// DATABASE_URL=<base de pruebas> PERMITIR_HOSTS_PRIVADOS=1 SCRAPER_RETARDO_MS=0 npx tsx worker/test-enriquecer.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pool } from "../src/lib/db";
import { distanciaM, mejorCoincidencia, similitud } from "../src/lib/enlazar";
import { importarCenso } from "../src/lib/censo";
import { aPoi, contactoDeEtiquetas, importarOsm, normalizarTelefonos } from "../src/lib/osm-import";
import { utm30ALatLon } from "../src/lib/geo";
import { contextoMemoria } from "../src/lib/plataforma";
import { enriquecerCenso } from "./actors/enriquecer-censo";

let fallos = 0;
const prueba = async (n: string, f: () => Promise<void> | void) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "enr-"));
const escribir = (n: string, t: string) => { const f = path.join(dir, n); fs.writeFileSync(f, t); return f; };

const COLS = ["id_local", "rotulo", "desc_distrito_local", "desc_barrio_local", "coordenada_x_local", "coordenada_y_local", "desc_situacion_local", "clase_vial_acceso", "desc_vial_acceso", "num_acceso", "id_seccion", "desc_seccion", "id_division", "desc_division", "id_epigrafe", "desc_epigrafe"];
const q = (v: string) => `"${v}"`;
const csvCenso = (ls: { id: number; rotulo: string; x?: string; y?: string }[]) =>
  [COLS.map(q).join(";"), ...ls.map((l) => [l.id, q(l.rotulo), q("CENTRO"), q("JUSTICIA"), l.x ?? "440554.59", l.y ?? "4475338.53", q("Abierto"), q("CALLE"), q("BARCELO"), q("000005"), q("I"), q("HOSTELERÍA"), q("56"), q("SERVICIOS DE COMIDAS Y BEBIDAS"), q("561005"), q("CAFETERÍA")].join(";"))].join("\n") + "\n";

const P0 = utm30ALatLon(440554.59, 4475338.53);
const sitio = (m: number, dir: "n" | "e" = "n") => (dir === "n" ? { lat: P0.lat + m / 111195, lon: P0.lon } : { lat: P0.lat, lon: P0.lon + m / (111195 * Math.cos((P0.lat * Math.PI) / 180)) });

async function main() {
  await prueba("distancia: 0,001° de latitud ≈ 111 m", () => {
    const d = distanciaM({ lat: 40, lon: -3 }, { lat: 40.001, lon: -3 });
    assert.ok(d > 110 && d < 112, String(d));
    assert.equal(distanciaM(P0, P0), 0);
  });

  await prueba("similitud: iguales, con tildes, genéricas ignoradas y marcas distintas NO se confunden", () => {
    assert.equal(similitud("CAFE CENTRAL", "Café Central"), 1);
    assert.equal(similitud("H&M", "H & M"), 1);
    assert.ok(similitud("LA MALLORQUINA", "Pastelería La Mallorquina") >= 0.7);
    assert.ok(similitud("MESON CASA PEPE", "Casa Pepe") >= 0.7);
    assert.ok(similitud("ZARA", "Zara Home") < 0.7, "Zara ≠ Zara Home");
    assert.ok(similitud("Bar Pepe", "Bar Juan") < 0.5);
    assert.ok(similitud("Peluquería Rosa", "Hotel Sol") < 0.3);
    assert.equal(similitud("", "algo"), 0);
    assert.equal(similitud("---", "algo"), 0);
  });

  await prueba("cruce: acepta nombre igual cercano, rechaza lejano, rechaza cercano con otro nombre y elige el mejor", () => {
    const c = (nombre_n: string, m: number, extra = {}) => ({ nombre_n, ...sitio(m), ...extra });
    const alta = mejorCoincidencia("cafe central", P0, [c("cafe central", 30)]);
    assert.equal(alta?.confianza, "alta");
    assert.ok(alta!.distancia >= 29 && alta!.distancia <= 31);
    assert.equal(mejorCoincidencia("cafe central", P0, [c("cafe central", 300)]), null, "mismo nombre a 300 m");
    assert.equal(mejorCoincidencia("cafe central", P0, [c("bar los amigos", 5)]), null, "cerca pero otro negocio");
    assert.equal(mejorCoincidencia("cafe central", P0, [c("cafe central", 60)])?.confianza, "media");
    assert.ok(mejorCoincidencia("cafe central", P0, [c("cafe central", 150)]), "nombre idéntico a 150 m: se acepta");
    assert.equal(mejorCoincidencia("mesón casa pepe", P0, [c("casa pepe", 150)]), null, "parecido (no idéntico) a 150 m: no");
    const dos = mejorCoincidencia("cafe central", P0, [c("cafe central", 70, { id: "lejos" }), c("cafe central", 10, { id: "cerca" })]);
    assert.equal((dos!.candidato as { id?: string }).id, "cerca");
    assert.equal(mejorCoincidencia("zara", P0, [c("zara home", 20)]), null);
    assert.equal(mejorCoincidencia("zara", P0, []), null);
  });

  await prueba("cruce (error real detectado): un bar no se enlaza con un hostal que comparte el resto del nombre", () => {
    const c = (nombre_n: string, m: number) => ({ nombre_n, ...sitio(m) });
    assert.equal(mejorCoincidencia("cafe los arcos bar", P0, [c("hostal los arcos", 167)]), null, "167 m y tipos distintos");
    assert.equal(mejorCoincidencia("cafe los arcos bar", P0, [c("hostal los arcos", 10)]), null, "10 m pero un bar no es un hostal");
    assert.equal(mejorCoincidencia("bar central", P0, [c("hotel central", 5)]), null);
    assert.ok(similitud("Bar Central", "Hotel Central") < 0.7);
    assert.ok(mejorCoincidencia("hostal estrella 20", P0, [c("hostel estrella 20", 4)]), "hostal ≈ hostel: mismo tipo");
    assert.ok(mejorCoincidencia("la mallorquina", P0, [c("pastelería la mallorquina", 5)]), "un nombre sin tipo no se acusa");
  });

  await prueba("teléfonos: formatos españoles → +34…, varios, y descarta lo que no lo es", () => {
    assert.equal(normalizarTelefonos("+34 91 366 01 03"), "+34913660103");
    assert.equal(normalizarTelefonos("0034 913660103"), "+34913660103");
    assert.equal(normalizarTelefonos("913 660 103; 600 123 123"), "+34913660103;+34600123123");
    assert.equal(normalizarTelefonos("913660103 / 913660103"), "+34913660103");
    assert.equal(normalizarTelefonos("+44 20 7946 0958"), null);
    assert.equal(normalizarTelefonos("123"), null);
    assert.equal(normalizarTelefonos(undefined), null);
  });

  await prueba("etiquetas OSM: web vs redes, usuario → URL, email válido, teléfonos", () => {
    const c = contactoDeEtiquetas({ website: "https://www.facebook.com/barpepe", "contact:instagram": "@bar_pepe", "contact:website": "barpepe.es", email: "INFO@BarPepe.es", phone: "91 366 01 03", "contact:facebook": "no es nada válido!!" });
    assert.equal(c.web, "https://barpepe.es/");
    assert.equal(c.redes.instagram, "https://www.instagram.com/bar_pepe");
    assert.equal(c.redes.facebook, "https://www.facebook.com/barpepe");
    assert.equal(c.email, "info@barpepe.es");
    assert.equal(c.telefono, "+34913660103");
    assert.equal(contactoDeEtiquetas({ email: "esto no es un email" }).email, null);
    assert.equal(contactoDeEtiquetas({ website: "http://localhost" }).web, null);
  });

  await prueba("punto OSM: exige nombre, categoría de negocio y algún dato de contacto; usa el centro de las áreas", () => {
    const base = { type: "node", id: 1, lat: 40.4, lon: -3.7 };
    assert.equal(aPoi({ ...base, tags: { website: "https://a.es", shop: "bakery" } }), null, "sin nombre");
    assert.equal(aPoi({ ...base, tags: { name: "X", website: "https://a.es", highway: "bus_stop" } }), null, "no es un negocio");
    assert.equal(aPoi({ ...base, tags: { name: "X", shop: "bakery" } }), null, "sin contacto");
    const p = aPoi({ type: "way", id: 7, center: { lat: 40.41, lon: -3.71 }, tags: { name: "Panadería Ñ", shop: "bakery", phone: "913660103", "addr:street": "Calle X", "addr:housenumber": "4", "addr:postcode": "28004" } });
    assert.deepEqual([p?.lat, p?.lon, p?.nombre_n, p?.categoria, p?.direccion, p?.cod_postal], [40.41, -3.71, "panaderia n", "shop=bakery", "Calle X, 4", "28004"]);
  });

  await pool.query("TRUNCATE saas_osm_poi, saas_osm_cargas, saas_censo_locales, saas_censo_cargas");
  const el = (id: number, nombre: string, m: number, tags: Record<string, string>, dir: "n" | "e" = "n") => ({ type: "node", id, ...sitio(m, dir), tags: { name: nombre, amenity: "cafe", ...tags } });

  await prueba("importar OSM: guarda solo lo útil, repetir no duplica, bbox no retira y una carga mínima tampoco", async () => {
    const todos = { elements: [el(1, "Cafe Central", 20, { website: "http://x.es" }), el(2, "Sin contacto", 5, {}), el(3, "Bar Uno", 5, { phone: "913660103" }), el(4, "Bar Dos", 5, { email: "a@b.es" })] };
    const r = await importarOsm({ fuente: escribir("a.json", JSON.stringify(todos)) });
    assert.deepEqual([r.elementos, r.guardados, r.estado], [4, 3, "completa"]);
    await importarOsm({ fuente: escribir("a2.json", JSON.stringify(todos)) });
    assert.equal(Number((await pool.query("SELECT count(*) FROM saas_osm_poi")).rows[0].count), 3);
    const bbox = await importarOsm({ bbox: [40, -4, 41, -3], fuente: escribir("b.json", JSON.stringify({ elements: [todos.elements[0]] })) });
    assert.deepEqual([bbox.estado, bbox.retirados], ["parcial", 0]); // una carga por bbox es parcial y nunca retira
    const retirar = await importarOsm({ fuente: escribir("c.json", JSON.stringify({ elements: todos.elements.slice(0, 3) })) });
    assert.equal(retirar.retirados, 1); // «Bar Dos» ya no está y la carga trae ≥ la mitad
    const vacio = await importarOsm({ fuente: escribir("d.json", JSON.stringify({ elements: [] })) });
    assert.equal(vacio.retirados, 0, "una respuesta vacía no borra la tabla");
    assert.equal(Number((await pool.query("SELECT count(*) FROM saas_osm_poi")).rows[0].count), 2);
    await assert.rejects(importarOsm({ fuente: escribir("e.json", "no es json") }));
    assert.ok(Number((await pool.query("SELECT count(*) FROM saas_osm_cargas WHERE estado='fallida'")).rows[0].count) >= 1);
  });

  // ---------- Flujo completo con web falsa ----------
  const visitas: string[] = [];
  const web = http.createServer((rq, rs) => {
    const p = new URL(rq.url!, "http://x").pathname;
    visitas.push(p);
    if (p === "/robots.txt") return void rs.writeHead(404).end();
    rs.setHeader("content-type", "text/html; charset=utf-8");
    rs.end(`<html><head><title>Web</title></head><body><main><h1>Hola</h1><p>${"Texto de la web. ".repeat(30)}</p><p>Escríbenos a reservas@cafecentral.es</p><a href="https://www.instagram.com/cafecentral_mad">ig</a></main><footer>Tel. 910 123 456</footer></body></html>`);
  });
  await new Promise<void>((ok) => web.listen(0, "127.0.0.1", ok));
  const W = `http://127.0.0.1:${(web.address() as { port: number }).port}`;

  await pool.query("TRUNCATE saas_osm_poi, saas_osm_cargas");
  await importarCenso({
    fuente: escribir("censo.csv", csvCenso([
      { id: 1, rotulo: "CAFE CENTRAL" }, { id: 2, rotulo: "BAR PEPE" }, { id: 3, rotulo: "ZARA" }, { id: 4, rotulo: "SIN COORDENADAS", x: "", y: "" },
      { id: 5, rotulo: "CHAIN SHOP" }, { id: 6, rotulo: "CHAIN SHOP" },
    ])),
  });
  await importarOsm({
    fuente: escribir("osm.json", JSON.stringify({ elements: [
      el(10, "Café Central", 25, { website: `${W}/central`, phone: "91 366 01 03", "contact:instagram": "cafecentral" }),
      el(11, "Zara Home", 15, { website: `${W}/zarahome` }),
      el(12, "Chain Shop", 10, { website: `${W}/chain` }),
      el(13, "Chain Shop", 12, { website: `${W}/chain` }, "e"),
    ] })),
  });

  const correr = async (entrada: Record<string, unknown>) => {
    const { ctx, items } = contextoMemoria(enriquecerCenso.esquema.parse(entrada), 100000);
    await enriquecerCenso.run(ctx);
    return items as any[];
  };
  const por = (items: any[], id: number) => items.find((i) => i.idLocal === id);

  await prueba("actor: cruza por nombre y distancia, no confunde Zara con Zara Home y explica por qué no cruza", async () => {
    const r = await correr({ actividad: "cafeter" });
    assert.equal(r.length, 6);
    const a = por(r, 1);
    assert.equal(a.cruce.estado, "cruzado");
    assert.equal(a.cruce.confianza, "alta");
    assert.equal(a.web, `${W}/central`);
    assert.deepEqual(a.telefonos, ["+34913660103"]);
    assert.equal(a.instagram, "https://www.instagram.com/cafecentral");
    assert.equal(a.cruce.webLeida, false); // por defecto no se leen webs
    assert.match(a.cruce.osmUrl, /openstreetmap\.org\/node\/10$/);
    assert.deepEqual(a.fuentes.length, 2);
    assert.equal(por(r, 2).cruce.estado, "sin coincidencia");
    assert.equal(por(r, 3).cruce.estado, "sin coincidencia", "ZARA no debe cruzar con Zara Home");
    assert.equal(por(r, 4).cruce.estado, "sin coordenadas");
    assert.equal(por(r, 2).web, null);
    assert.equal(visitas.filter((v) => v !== "/robots.txt").length, 0, "sin leerWebs no se toca ninguna web");
  });

  await prueba("actor: soloConCoincidencia deja únicamente los cruzados", async () => {
    const r = await correr({ actividad: "cafeter", soloConCoincidencia: true });
    assert.deepEqual(r.map((i) => i.idLocal).sort(), [1, 5, 6]);
  });

  await prueba("actor: leerWebs añade teléfono, email y red de la propia web; las cadenas comparten una sola lectura", async () => {
    visitas.length = 0;
    const r = await correr({ actividad: "cafeter", leerWebs: true, maxWebs: 10, soloConCoincidencia: true });
    const a = por(r, 1);
    assert.equal(a.cruce.webLeida, true);
    assert.deepEqual(a.telefonos.sort(), ["+34910123456", "+34913660103"]);
    assert.deepEqual(a.emails, ["reservas@cafecentral.es"]);
    assert.equal(a.instagram, "https://www.instagram.com/cafecentral", "lo de OSM manda sobre lo de la web");
    assert.equal(visitas.filter((v) => v === "/chain").length, 1, "dos locales de la misma cadena → una lectura");
    assert.equal(visitas.filter((v) => v === "/central").length, 1);
  });

  await prueba("actor: maxWebs limita las lecturas y lo dice en el resultado", async () => {
    visitas.length = 0;
    const r = await correr({ actividad: "cafeter", leerWebs: true, maxWebs: 1, soloConCoincidencia: true });
    assert.equal(visitas.filter((v) => v !== "/robots.txt").length, 1);
    const sinLeer = r.filter((i) => typeof i.cruce.webLeida === "string");
    assert.ok(sinLeer.length >= 1 && /límite/.test(sinLeer[0].cruce.webLeida));
    assert.equal((await correr({ actividad: "cafeter", leerWebs: true, maxWebs: 0, soloConCoincidencia: true })).every((i) => i.cruce.webLeida !== true), true);
  });

  await prueba("actor: una web caída no rompe el resultado (queda anotada)", async () => {
    const r = await correr({ nombre: "chain", leerWebs: true, maxWebs: 5 });
    await pool.query("UPDATE saas_osm_poi SET web='http://127.0.0.1:1/' WHERE osm_id=12");
    const r2 = await correr({ nombre: "chain", leerWebs: true, maxWebs: 5 });
    assert.equal(r.length, 2);
    assert.equal(r2.length, 2);
    assert.ok(r2.some((i) => typeof i.cruce.webLeida === "string" && /robots|error/i.test(i.cruce.webLeida)));
  });

  await prueba("actor: avisa si falta el censo o OpenStreetMap", async () => {
    await pool.query("TRUNCATE saas_osm_poi");
    await assert.rejects(correr({}), /osm:importar/);
    await pool.query("TRUNCATE saas_censo_locales");
    await assert.rejects(correr({}), /censo:importar/);
  });

  web.close();
  await pool.query("TRUNCATE saas_osm_poi, saas_osm_cargas, saas_censo_locales, saas_censo_cargas");
  fs.rmSync(dir, { recursive: true, force: true });
  await pool.end();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
