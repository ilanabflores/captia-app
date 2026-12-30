// Pruebas del importador del censo: DATABASE_URL=<base de pruebas, rol sin superusuario> npx tsx worker/test-censo.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pool } from "../src/lib/db";
import { filasCsv } from "../src/lib/csv-stream";
import { utm30ALatLon } from "../src/lib/geo";
import { completarCodigoPostal, importarCenso, normalizar } from "../src/lib/censo";
import { censoMadrid, filtroCenso } from "./actors/censo-madrid";
import { contextoMemoria } from "../src/lib/plataforma";

const COLS = ["id_local", "rotulo", "desc_distrito_local", "desc_barrio_local", "coordenada_x_local", "coordenada_y_local", "desc_situacion_local", "clase_vial_acceso", "desc_vial_acceso", "num_acceso", "id_seccion", "desc_seccion", "id_division", "desc_division", "id_epigrafe", "desc_epigrafe", "fx_carga"];
const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
type L = { id: number; rotulo: string; distrito?: string; barrio?: string; sit?: string; epi: string; desc: string; div?: string; sec?: string; x?: string; y?: string };
const csv = (ls: L[], crlf = false) =>
  "﻿" + [COLS.map(q).join(";"), ...ls.map((l) => [l.id, q(l.rotulo), q(l.distrito ?? "CENTRO              "), q(l.barrio ?? "JUSTICIA            "), l.x ?? "440554.59", l.y ?? "4475338.53", q(l.sit ?? "Abierto"), q("CALLE                   "), q("BARCELO                                           "), q("000005"), q("I"), q(l.sec ?? "HOSTELERÍA"), q(l.div ?? "56"), q(l.div === "96" ? "OTRAS ACTIVIDADES DE SERVICIOS PERSONALES" : "SERVICIOS DE COMIDAS Y BEBIDAS"), q(l.epi), q(l.desc), q("17/12/2026")].join(";"))].join(crlf ? "\r\n" : "\n") + "\n";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "censo-"));
const escribir = (nombre: string, texto: string) => { const f = path.join(dir, nombre); fs.writeFileSync(f, texto); return f; };
let fallos = 0;
const prueba = async (n: string, f: () => Promise<void>) => { try { await f(); console.log("✓", n); } catch (e) { fallos++; console.log("✗", n, "\n   ", (e as Error).message); } };
const contar = async () => Number((await pool.query("SELECT count(*) FROM saas_censo_locales")).rows[0].count);
const recoger = async (g: AsyncIterable<string[]>) => { const r: string[][] = []; for await (const f of g) r.push(f); return r; };
async function* trozos(t: string, n: number) { for (let i = 0; i < t.length; i += n) yield t.slice(i, i + n); }

async function main() {
  await pool.query("TRUNCATE saas_censo_locales, saas_censo_cargas");

  await prueba("CSV: comillas, \"\" escapadas, ; y saltos dentro de comillas, BOM, CRLF cortado entre trozos y sin salto final", async () => {
    const t = '﻿a;b;c\r\n"x;y";"di ""hola""";"línea1\nlínea2"\r\n\r\n1;;3';
    for (const n of [1, 2, 3, 7, 1000]) {
      assert.deepEqual(await recoger(filasCsv(trozos(t, n))), [["a", "b", "c"], ["x;y", 'di "hola"', "línea1\nlínea2"], ["1", "", "3"]], `trozos de ${n}`);
    }
    // bytes UTF-8 partidos por la mitad de un carácter
    const b = new TextEncoder().encode("ñ;é\n");
    assert.deepEqual(await recoger(filasCsv((async function* () { yield b.slice(0, 1); yield b.slice(1, 4); yield b.slice(4); })())), [["ñ", "é"]]);
  });

  await prueba("coordenadas: UTM 30N → lat/lon correctas en Madrid (Puerta del Sol y Calle Barceló)", async () => {
    const sol = utm30ALatLon(440300.9, 4474285.5); // Km 0
    assert.ok(Math.abs(sol.lat - 40.4168) < 0.003 && Math.abs(sol.lon - -3.7038) < 0.003, JSON.stringify(sol));
    const g = utm30ALatLon(440554.59, 4475338.53);
    assert.ok(g.lat > 40.42 && g.lat < 40.43 && g.lon > -3.71 && g.lon < -3.69, JSON.stringify(g));
  });

  await prueba("normalizar: sin tildes, minúsculas y espacios", async () => {
    assert.equal(normalizar("  HOSTELERÍA   y  Cañas "), "hosteleria y canas");
  });

  const base: L[] = [
    { id: 1, rotulo: "Café Central", epi: "561004", desc: "BAR RESTAURANTE" },
    { id: 1, rotulo: "Café Central", epi: "561005", desc: "CAFETERÍA" }, // 2.ª actividad del mismo local
    { id: 2, rotulo: "Peluquería Rosa", epi: "960201", desc: "PELUQUERÍA", div: "96", sec: "OTROS SERVICIOS", distrito: "CHAMBERI", barrio: "TRAFALGAR" },
    { id: 3, rotulo: "Bar Cerrado", epi: "561004", desc: "BAR RESTAURANTE", sit: "Cerrado" },
    { id: 4, rotulo: "Hotel Sol", epi: "551001", desc: "HOTEL", div: "55", distrito: "SALAMANCA", barrio: "GOYA" },
  ];

  await prueba("importar: guarda filas, agrupa actividades, descarta basura y registra la carga", async () => {
    const mala = csv(base).trimEnd() + '\nabc;"Sin id";;;;;;;;;;;;;;;\n1;"cortada"\n';
    const r = await importarCenso({ fuente: escribir("a.csv", mala), lote: 2 });
    assert.equal(r.filas, 5);
    assert.equal(r.descartadas, 1); // id no numérico; la fila cortada se ignora antes
    assert.equal(r.estado, "completa");
    assert.equal(await contar(), 5);
    const l = (await pool.query("SELECT * FROM saas_censo_locales WHERE id_local=2")).rows[0];
    assert.equal(l.direccion, "CALLE BARCELO, 5");
    assert.equal(l.distrito_n, "chamberi");
    assert.ok(l.lat > 40.4 && l.lon < -3.6);
    assert.equal((await pool.query("SELECT estado, filas FROM saas_censo_cargas WHERE id=$1", [r.cargaId])).rows[0].estado, "completa");
  });

  await prueba("importar dos veces no duplica; una carga con cambios actualiza y retira lo que ya no sale", async () => {
    const f = escribir("b.csv", csv(base));
    await importarCenso({ fuente: f });
    assert.equal(await contar(), 5);
    const nueva = base.filter((l) => l.id !== 4).map((l) => (l.id === 2 ? { ...l, rotulo: "Peluquería Rosa y Co" } : l));
    const r = await importarCenso({ fuente: escribir("c.csv", csv(nueva, true)) }); // con CRLF
    assert.equal(r.retiradas, 1);
    assert.equal(await contar(), 4);
    assert.equal((await pool.query("SELECT rotulo FROM saas_censo_locales WHERE id_local=2")).rows[0].rotulo, "Peluquería Rosa y Co");
  });

  await prueba("seguridad: carga parcial (--max-filas) o con menos de la mitad de filas NO retira nada", async () => {
    const antes = await contar();
    const p = await importarCenso({ fuente: escribir("d.csv", csv(base)), maxFilas: 2 });
    assert.equal(p.estado, "parcial");
    assert.equal(p.retiradas, 0);
    assert.ok((await contar()) >= antes);
    const pequena = await importarCenso({ fuente: escribir("e.csv", csv([base[0]])) });
    assert.equal(pequena.retiradas, 0, "1 fila frente a varias: parece un fichero roto");
    assert.ok((await contar()) >= antes);
  });

  await prueba("formato distinto o fichero vacío → error claro y carga marcada como fallida", async () => {
    await assert.rejects(importarCenso({ fuente: escribir("f.csv", "uno;dos\n1;2\n") }), /faltan: .*id_local/);
    await assert.rejects(importarCenso({ fuente: escribir("g.csv", "") }), /vacío/);
    await assert.rejects(importarCenso({ fuente: path.join(dir, "no-existe.csv") }));
    assert.ok(Number((await pool.query("SELECT count(*) FROM saas_censo_cargas WHERE estado='fallida'")).rows[0].count) >= 3);
  });

  await prueba("código postal: se completa desde el otro fichero por id_local", async () => {
    await importarCenso({ fuente: escribir("h.csv", csv(base)) });
    const cp = '"id_local";"cod_postal"\n1;28004\n2;28010\n9999;28001\n3;"abc"\n';
    assert.equal(await completarCodigoPostal(escribir("cp.csv", cp)), 3); // id 1 tiene 2 filas (actividades) + id 2
    assert.equal((await pool.query("SELECT cod_postal FROM saas_censo_locales WHERE id_local=2")).rows[0].cod_postal, "28010");
    assert.equal((await pool.query("SELECT cod_postal FROM saas_censo_locales WHERE id_local=3")).rows[0].cod_postal, null);
  });

  const consulta = async (entrada: Record<string, unknown>) => {
    const e = censoMadrid.esquema.parse(entrada);
    const { ctx, items } = contextoMemoria(e, 100000);
    await censoMadrid.run(ctx);
    return items as any[];
  };

  await prueba("actor: filtra por actividad sin tildes, agrupa actividades por local y solo abiertos por defecto", async () => {
    const r = await consulta({ actividad: "cafeteria" });
    assert.equal(r.length, 1);
    assert.equal(r[0].nombre, "Café Central");
    assert.deepEqual(r[0].actividades, ["CAFETERÍA"]);
    assert.match(r[0].fuente, /CC BY 4.0/);
    const hosteleria = await consulta({ actividad: "HOSTELERIA" });
    assert.deepEqual(hosteleria.map((x) => x.nombre).sort(), ["Café Central", "Hotel Sol"]);
    assert.equal(hosteleria.find((x) => x.nombre === "Café Central").actividades.length, 2);
    assert.equal((await consulta({ actividad: "bar restaurante" })).length, 1);
    assert.equal((await consulta({ actividad: "bar restaurante", situacion: "cualquiera" })).length, 2);
  });

  await prueba("actor: filtros de distrito, barrio, nombre y max; caracteres especiales no rompen la consulta", async () => {
    assert.deepEqual((await consulta({ distritos: ["chamberi"] })).map((x) => x.nombre), ["Peluquería Rosa"]);
    assert.equal((await consulta({ distritos: ["salamanca", "chamberi"] })).length, 2);
    assert.equal((await consulta({ barrio: "goya" })).length, 1);
    assert.equal((await consulta({ nombre: "rosa" })).length, 1);
    assert.equal((await consulta({ max: 1 })).length, 1);
    for (const raro of ["%", "_", "\\", "'; DROP TABLE saas_censo_locales; --", "a%b_c"]) assert.equal((await consulta({ actividad: raro })).length, 0, raro);
    assert.ok((await contar()) > 0);
    assert.throws(() => censoMadrid.esquema.parse({ distritos: ["narnia"] }), /Distrito/);
    assert.throws(() => censoMadrid.esquema.parse({ max: 10_000_000 }));
    assert.equal(filtroCenso({ distritos: [], situacion: "cualquiera" }).sql, "");
  });

  await prueba("motor: un run del actor guarda el dataset en bloque (2500 locales) y cuenta los resultados", async () => {
    const { crearRun, ejecutarRun, leerItems, leerRun } = await import("../src/lib/plataforma");
    const { withOrg } = await import("../src/lib/db");
    const org = (await pool.query("INSERT INTO saas_organizaciones (nombre) VALUES ('test-censo') RETURNING id")).rows[0].id as string;
    try {
      const grande: L[] = Array.from({ length: 2500 }, (_, i) => ({ id: 100 + i, rotulo: `Local ${i}`, epi: "561004", desc: "BAR RESTAURANTE" }));
      await importarCenso({ fuente: escribir("grande.csv", csv(grande)) });
      const run = await crearRun(org, "censo-madrid", { actividad: "bar", max: 5000 }, "api");
      const [r] = (await withOrg(org, (c) => c.query("UPDATE saas_runs SET estado='RUNNING' WHERE id=$1 RETURNING *", [run.id]))).rows;
      await ejecutarRun(org, r);
      const fin = (await leerRun(org, run.id))!;
      assert.equal(fin.estado, "SUCCEEDED", fin.error ?? "");
      assert.equal(fin.stats.items, 2500);
      const { items, total } = await leerItems(org, fin.dataset_id!, 0, 3);
      assert.equal(total, 2500);
      assert.equal((items[0] as { fuente: string }).fuente.includes("datos.madrid.es"), true);
    } finally {
      await pool.query("DELETE FROM saas_organizaciones WHERE id=$1", [org]);
    }
  });

  await prueba("actor: con el censo vacío da un error que dice qué hacer", async () => {
    await pool.query("TRUNCATE saas_censo_locales");
    await assert.rejects(consulta({}), /censo:importar/);
  });

  await pool.query("TRUNCATE saas_censo_locales, saas_censo_cargas");
  fs.rmSync(dir, { recursive: true, force: true });
  await pool.end();
  console.log(fallos ? `\n${fallos} prueba(s) fallaron` : "\nTodo bien");
  process.exit(fallos ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
