// Importador del Censo de locales y sus actividades del Ayuntamiento de Madrid (datos.madrid.es, CC BY 4.0).
import fs from "node:fs";
import { Readable } from "node:stream";
import { pool } from "@/lib/db";
import { filasCsv } from "@/lib/csv-stream";
import { utm30ALatLon } from "@/lib/geo";

const BASE = "https://datos.madrid.es/dataset/200085-0-censo-locales/resource";
/** Locales con su actividad económica (≈125 MB). Si el Ayuntamiento renumera los recursos, se cambia con --fuente. */
export const URL_ACTIVIDADES = `${BASE}/200085-5-censo-locales/download/200085-5-censo-locales.csv`;
/** Locales con código postal y horarios (≈90 MB): se usa solo para completar el código postal. */
export const URL_LOCALES = `${BASE}/200085-1-censo-locales/download/200085-1-censo-locales.csv`;
export const ATRIBUCION = "Ayuntamiento de Madrid · Censo de locales y sus actividades (datos.madrid.es) · CC BY 4.0";

export const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const REQUERIDAS = ["id_local", "rotulo", "desc_distrito_local", "desc_barrio_local", "coordenada_x_local", "coordenada_y_local", "desc_situacion_local", "clase_vial_acceso", "desc_vial_acceso", "num_acceso", "id_seccion", "desc_seccion", "id_division", "desc_division", "id_epigrafe", "desc_epigrafe"];

type Fila = { id_local: number; id_epigrafe: string; rotulo: string | null; distrito: string; distrito_n: string; barrio: string; direccion: string; lat: number | null; lon: number | null; situacion: string; seccion: string; division_id: string; division: string; epigrafe: string; texto_n: string; rotulo_n: string };

export type Resultado = { filas: number; descartadas: number; locales: number; retiradas: number; estado: "completa" | "parcial"; cargaId: number };

async function* bytes(fuente: string, userAgent: string): AsyncGenerator<Uint8Array> {
  if (/^https?:\/\//i.test(fuente)) {
    const r = await fetch(fuente, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(30 * 60_000) });
    if (!r.ok || !r.body) throw new Error(`El portal respondió HTTP ${r.status} al pedir ${fuente}`);
    for await (const t of Readable.fromWeb(r.body as never)) yield t as Uint8Array;
  } else {
    for await (const t of fs.createReadStream(fuente)) yield t as Uint8Array;
  }
}

/** Lee el CSV y entrega las filas ya limpias; valida que estén las columnas que necesitamos (por si el portal cambia el formato). */
async function* leerFilas(fuente: string, userAgent: string, requeridas: string[]): AsyncGenerator<{ get: (c: string) => string }> {
  let col: Map<string, number> | null = null;
  let ancho = 0;
  for await (const f of filasCsv(bytes(fuente, userAgent))) {
    if (!col) {
      col = new Map(f.map((n, i) => [n.trim(), i]));
      ancho = f.length;
      const faltan = requeridas.filter((c) => !col!.has(c));
      if (faltan.length) throw new Error(`El fichero no tiene las columnas esperadas (faltan: ${faltan.join(", ")}). ¿Cambió el formato del portal?`);
      continue;
    }
    if (f.length !== ancho) continue; // fila cortada (descarga truncada) o corrupta
    yield { get: (c) => (f[col!.get(c)!] ?? "").trim() };
  }
  if (!col) throw new Error("El fichero está vacío");
}

const num = (v: string) => (v && Number.isFinite(Number(v)) ? Number(v) : null);

function aFila(r: { get: (c: string) => string }): Fila | null {
  const id = Number(r.get("id_local"));
  const epi = r.get("id_epigrafe");
  if (!Number.isInteger(id) || id <= 0 || !epi) return null;
  const x = num(r.get("coordenada_x_local")), y = num(r.get("coordenada_y_local"));
  const pos = x && y ? utm30ALatLon(x, y) : null;
  const rotulo = r.get("rotulo") || null;
  const numero = r.get("num_acceso").replace(/^0+(?=\d)/, "");
  const direccion = [r.get("clase_vial_acceso"), r.get("desc_vial_acceso")].filter(Boolean).join(" ") + (numero && numero !== "0" ? `, ${numero}` : "");
  const distrito = r.get("desc_distrito_local");
  const [epigrafe, division, seccion] = [r.get("desc_epigrafe"), r.get("desc_division"), r.get("desc_seccion")];
  return {
    id_local: id, id_epigrafe: epi, rotulo, distrito, distrito_n: normalizar(distrito), barrio: r.get("desc_barrio_local"), direccion,
    lat: pos ? Math.round(pos.lat * 1e6) / 1e6 : null, lon: pos ? Math.round(pos.lon * 1e6) / 1e6 : null,
    situacion: r.get("desc_situacion_local"), seccion, division_id: r.get("id_division"), division, epigrafe,
    texto_n: normalizar(`${epigrafe} ${division} ${seccion}`), rotulo_n: normalizar(rotulo ?? ""),
  };
}

async function guardar(lote: Map<string, Fila>, carga: Date) {
  const f = [...lote.values()];
  if (!f.length) return;
  const col = <K extends keyof Fila>(k: K) => f.map((x) => x[k]);
  await pool.query(
    `INSERT INTO saas_censo_locales (id_local,id_epigrafe,rotulo,distrito,distrito_n,barrio,direccion,lat,lon,situacion,seccion,division_id,division,epigrafe,texto_n,rotulo_n,carga)
     SELECT *, $17::timestamptz FROM unnest($1::bigint[],$2::text[],$3::text[],$4::text[],$5::text[],$6::text[],$7::text[],$8::float8[],$9::float8[],$10::text[],$11::text[],$12::text[],$13::text[],$14::text[],$15::text[],$16::text[])
     ON CONFLICT (id_local,id_epigrafe) DO UPDATE SET rotulo=EXCLUDED.rotulo, distrito=EXCLUDED.distrito, distrito_n=EXCLUDED.distrito_n, barrio=EXCLUDED.barrio, direccion=EXCLUDED.direccion,
       lat=EXCLUDED.lat, lon=EXCLUDED.lon, situacion=EXCLUDED.situacion, seccion=EXCLUDED.seccion, division_id=EXCLUDED.division_id, division=EXCLUDED.division,
       epigrafe=EXCLUDED.epigrafe, texto_n=EXCLUDED.texto_n, rotulo_n=EXCLUDED.rotulo_n, carga=EXCLUDED.carga`,
    [col("id_local"), col("id_epigrafe"), col("rotulo"), col("distrito"), col("distrito_n"), col("barrio"), col("direccion"), col("lat"), col("lon"), col("situacion"), col("seccion"), col("division_id"), col("division"), col("epigrafe"), col("texto_n"), col("rotulo_n"), carga.toISOString()]
  );
}

export type Opciones = { fuente?: string; maxFilas?: number; lote?: number; userAgent?: string; log?: (m: string) => void };

/**
 * Importa (o refresca) el censo. Es seguro repetirlo: actualiza lo que existe y, solo si la carga fue completa y
 * no perdió más de la mitad de los locales, retira los que ya no aparecen en el censo.
 */
export async function importarCenso(o: Opciones = {}): Promise<Resultado> {
  const { fuente = URL_ACTIVIDADES, maxFilas = Infinity, lote: tam = 2000, userAgent = "CaptiaBot/0.1 (importador del censo de locales)", log = () => {} } = o;
  const carga = new Date();
  const previas = Number((await pool.query("SELECT count(*) FROM saas_censo_locales")).rows[0].count);
  const cargaId = (await pool.query("INSERT INTO saas_censo_cargas (fuente, inicio) VALUES ($1,$2) RETURNING id", [fuente, carga])).rows[0].id as number;
  let filas = 0, descartadas = 0;
  let lote = new Map<string, Fila>();
  try {
    for await (const r of leerFilas(fuente, userAgent, REQUERIDAS)) {
      if (filas >= maxFilas) break;
      const f = aFila(r);
      if (!f) { descartadas++; continue; }
      lote.set(`${f.id_local}|${f.id_epigrafe}`, f);
      filas++;
      if (lote.size >= tam) {
        await guardar(lote, carga);
        lote = new Map();
        if (filas % 50_000 < tam) log(`${filas.toLocaleString("es-ES")} filas…`);
      }
    }
    await guardar(lote, carga);
    const completa = filas < maxFilas; // si paramos por --max-filas, la carga es parcial
    let retiradas = 0;
    if (completa && filas >= previas * 0.5) {
      retiradas = (await pool.query("DELETE FROM saas_censo_locales WHERE carga < $1", [carga])).rowCount ?? 0;
    } else if (completa) {
      log(`⚠ La carga trae ${filas} filas y había ${previas}: no se retira nada por precaución.`);
    }
    const estado = completa ? "completa" : "parcial";
    const locales = Number((await pool.query("SELECT count(DISTINCT id_local) FROM saas_censo_locales")).rows[0].count);
    await pool.query("UPDATE saas_censo_cargas SET fin=now(), filas=$2, retiradas=$3, estado=$4 WHERE id=$1", [cargaId, filas, retiradas, estado]);
    return { filas, descartadas, locales, retiradas, estado, cargaId };
  } catch (e) {
    await pool.query("UPDATE saas_censo_cargas SET fin=now(), filas=$2, estado='fallida', error=$3 WHERE id=$1", [cargaId, filas, (e as Error).message.slice(0, 500)]);
    throw e;
  }
}

/** Completa el código postal desde el otro fichero del censo (locales con horarios). Devuelve cuántos locales actualizó. */
export async function completarCodigoPostal(fuente = URL_LOCALES, opciones: { maxFilas?: number; userAgent?: string } = {}): Promise<number> {
  let ids: number[] = [], cps: string[] = [];
  let hechos = 0, leidas = 0;
  const volcar = async () => {
    if (!ids.length) return;
    hechos += (await pool.query("UPDATE saas_censo_locales t SET cod_postal = v.cp FROM unnest($1::bigint[], $2::text[]) AS v(id, cp) WHERE t.id_local = v.id AND t.cod_postal IS DISTINCT FROM v.cp", [ids, cps])).rowCount ?? 0;
    ids = []; cps = [];
  };
  for await (const r of leerFilas(fuente, opciones.userAgent ?? "CaptiaBot/0.1 (importador del censo de locales)", ["id_local", "cod_postal"])) {
    if (leidas++ >= (opciones.maxFilas ?? Infinity)) break;
    const id = Number(r.get("id_local")), cp = r.get("cod_postal");
    if (!Number.isInteger(id) || !/^\d{5}$/.test(cp)) continue;
    ids.push(id); cps.push(cp);
    if (ids.length >= 5000) await volcar();
  }
  await volcar();
  return hechos;
}
