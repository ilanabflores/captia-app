// Motor de la plataforma de scraping (estilo Apify): runs, datasets, cola, tokens.
// Lo usan la app (API y consola) y el worker (worker/runs.ts).
import { createHash, randomBytes } from "node:crypto";
import { pool, withOrg } from "@/lib/db";
import { ACTORS, type Contexto } from "../../worker/actors";
import { encolarEnvios } from "@/lib/webhooks";

export const MAX_EN_COLA = 20; // runs sin terminar por organización

export type Run = {
  id: string;
  actor: string;
  input: Record<string, unknown>;
  estado: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "ABORTING" | "ABORTED";
  origen: string;
  dataset_id: string | null;
  error: string | null;
  stats: { items?: number; paginas?: number; fallos?: number };
  log: string;
  creado_en: Date;
  inicio: Date | null;
  fin: Date | null;
};

export class ErrorPlataforma extends Error {
  constructor(message: string, public codigo = 400) {
    super(message);
  }
}

/** Normaliza una URL escrita a medias («hola.coffee» → https://hola.coffee). */
const conProtocolo = (v: unknown) => (typeof v === "string" && v && !/^[a-z]+:\/\//i.test(v) ? `https://${v.trim()}` : v);

export function validarEntrada(slug: string, bruta: unknown) {
  const actor = ACTORS[slug];
  if (!actor) throw new ErrorPlataforma(`El actor «${slug}» no existe`, 404);
  const obj = { ...((bruta as Record<string, unknown>) ?? {}) };
  if ("url" in obj) obj.url = conProtocolo(obj.url);
  const r = actor.esquema.safeParse(obj);
  if (!r.success) {
    throw new ErrorPlataforma(r.error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; "));
  }
  return { actor, input: r.data as Record<string, unknown> };
}

export async function crearRun(orgId: string, slug: string, bruta: unknown, origen: "ui" | "api" | "schedule" = "ui", programacionId: string | null = null): Promise<Run> {
  const { input } = validarEntrada(slug, bruta);
  return withOrg(orgId, async (c) => {
    const { rows: n } = await c.query("SELECT count(*)::int AS n FROM saas_runs WHERE estado IN ('QUEUED','RUNNING','ABORTING')");
    if (n[0].n >= MAX_EN_COLA) throw new ErrorPlataforma(`Ya tienes ${MAX_EN_COLA} ejecuciones sin terminar. Espera a que acaben.`, 429);
    const { rows } = await c.query(
      "INSERT INTO saas_runs (organizacion_id, actor, input, origen, programacion_id) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [orgId, slug, JSON.stringify(input), origen, programacionId]
    );
    return rows[0] as Run;
  });
}

export const leerRun = (orgId: string, id: string) =>
  withOrg(orgId, async (c) => ((await c.query("SELECT * FROM saas_runs WHERE id=$1", [id])).rows[0] as Run | undefined) ?? null);

export const listarRuns = (orgId: string, limite = 30, actor?: string) =>
  withOrg(orgId, async (c) =>
    (await c.query(`SELECT id, actor, estado, origen, stats, creado_en, inicio, fin, error FROM saas_runs ${actor ? "WHERE actor=$2" : ""} ORDER BY creado_en DESC LIMIT $1`, actor ? [limite, actor] : [limite])).rows as Run[]
  );

/** Pide parar un run: si aún no empezó se cancela al instante; si está en marcha, el actor para en su siguiente paso. */
export async function abortarRun(orgId: string, id: string): Promise<Run | null> {
  return withOrg(orgId, async (c) => {
    const { rows } = await c.query(
      `UPDATE saas_runs SET estado = CASE estado WHEN 'QUEUED' THEN 'ABORTED' ELSE 'ABORTING' END,
              fin = CASE estado WHEN 'QUEUED' THEN now() ELSE fin END
       WHERE id=$1 AND estado IN ('QUEUED','RUNNING') RETURNING *`,
      [id]
    );
    return (rows[0] as Run) ?? null;
  });
}

// ---------- Datasets ----------
export async function leerItems(orgId: string, datasetId: string, desde = 0, limite = 100) {
  return withOrg(orgId, async (c) => {
    const { rows } = await c.query("SELECT datos FROM saas_dataset_items WHERE dataset_id=$1 ORDER BY id OFFSET $2 LIMIT $3", [datasetId, desde, limite]);
    const total = (await c.query("SELECT count(*)::int AS n FROM saas_dataset_items WHERE dataset_id=$1", [datasetId])).rows[0].n as number;
    return { items: rows.map((r) => r.datos as Record<string, unknown>), total };
  });
}

/** Aplana un item para CSV: objetos y listas se guardan como JSON en la celda. */
export function filasCsv(items: Record<string, unknown>[]): (string | number | null)[][] {
  const cols = [...new Set(items.flatMap((i) => Object.keys(i)))];
  const celda = (v: unknown) => (v == null ? null : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? String(v) : (v as string | number));
  return [cols, ...items.map((i) => cols.map((c) => celda(i[c])))];
}

// ---------- Tokens de API ----------
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function crearToken(orgId: string, nombre: string): Promise<string> {
  const token = "cap_" + randomBytes(24).toString("base64url");
  await pool.query("INSERT INTO saas_tokens (organizacion_id, nombre, prefijo, hash) VALUES ($1,$2,$3,$4)", [orgId, nombre.slice(0, 60) || "Token", token.slice(0, 8), hashToken(token)]);
  return token; // solo se devuelve aquí: en la base queda únicamente su hash
}

export const listarTokens = async (orgId: string) =>
  (await pool.query("SELECT id, nombre, prefijo, creado_en, ultimo_uso FROM saas_tokens WHERE organizacion_id=$1 ORDER BY creado_en DESC", [orgId])).rows as { id: string; nombre: string; prefijo: string; creado_en: Date; ultimo_uso: Date | null }[];

export const borrarToken = (orgId: string, id: string) => pool.query("DELETE FROM saas_tokens WHERE id=$1 AND organizacion_id=$2", [id, orgId]);

/** Organización a la que pertenece el token de `Authorization: Bearer cap_…`, o null. */
export async function orgDeToken(cabecera: string | null): Promise<string | null> {
  const t = /^Bearer (cap_[A-Za-z0-9_-]{20,80})$/.exec(cabecera ?? "")?.[1];
  if (!t) return null;
  const { rows } = await pool.query("UPDATE saas_tokens SET ultimo_uso = now() WHERE hash=$1 RETURNING organizacion_id", [hashToken(t)]);
  return rows[0]?.organizacion_id ?? null;
}

// ---------- Ejecución ----------
function contextoBD(orgId: string, run: Run, datasetId: string): Contexto<any> {
  let ultimoAbort = 0;
  let abortado = false;
  const actualizar = (sql: string, params: unknown[] = []) => withOrg(orgId, (c) => c.query(sql, [run.id, ...params]));
  return {
    input: run.input,
    async log(m) {
      const linea = `[${new Date().toISOString().slice(11, 19)}] ${m}\n`;
      await actualizar("UPDATE saas_runs SET log = right(log || $2, 20000) WHERE id=$1", [linea]);
    },
    async push(item) {
      await withOrg(orgId, async (c) => {
        await c.query("INSERT INTO saas_dataset_items (organizacion_id, dataset_id, datos) VALUES ($1,$2,$3)", [orgId, datasetId, JSON.stringify(item)]);
        await c.query("UPDATE saas_runs SET stats = jsonb_set(stats, '{items}', (COALESCE(stats->>'items','0')::int + 1)::text::jsonb) WHERE id=$1", [run.id]);
      });
    },
    async pushMany(items) {
      if (!items.length) return;
      await withOrg(orgId, async (c) => {
        await c.query("INSERT INTO saas_dataset_items (organizacion_id, dataset_id, datos) SELECT $1, $2, x FROM jsonb_array_elements($3::jsonb) AS x", [orgId, datasetId, JSON.stringify(items)]);
        await c.query("UPDATE saas_runs SET stats = jsonb_set(stats, '{items}', (COALESCE(stats->>'items','0')::int + $2)::text::jsonb) WHERE id=$1", [run.id, items.length]);
      });
    },
    async encolar(url, profundidad) {
      const r = await actualizar("INSERT INTO saas_cola (organizacion_id, run_id, url, profundidad) SELECT organizacion_id, id, $2, $3 FROM saas_runs WHERE id=$1 ON CONFLICT DO NOTHING", [url, profundidad]);
      return (r.rowCount ?? 0) > 0;
    },
    async siguiente() {
      const r = await actualizar(
        `UPDATE saas_cola SET estado='handled' WHERE id = (SELECT id FROM saas_cola WHERE run_id=$1 AND estado='pending' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING url, profundidad`
      );
      return r.rows[0] ? { url: r.rows[0].url, profundidad: r.rows[0].profundidad } : null;
    },
    async terminada(url, ok) {
      await actualizar(`UPDATE saas_cola SET estado=$3 WHERE run_id=$1 AND url=$2`, [url, ok ? "handled" : "failed"]);
      await actualizar(`UPDATE saas_runs SET stats = jsonb_set(stats, $2::text[], (COALESCE(stats->>$3,'0')::int + 1)::text::jsonb) WHERE id=$1`, [ok ? "{paginas}" : "{fallos}", ok ? "paginas" : "fallos"]);
    },
    async abortado() {
      if (abortado || Date.now() - ultimoAbort < 1500) return abortado;
      ultimoAbort = Date.now();
      const r = await actualizar("SELECT estado FROM saas_runs WHERE id=$1");
      abortado = r.rows[0]?.estado === "ABORTING";
      return abortado;
    },
    async kvSet(clave, valor, tipo = "application/json") {
      const texto = typeof valor === "string" ? valor : JSON.stringify(valor);
      await actualizar("INSERT INTO saas_kv (organizacion_id, run_id, clave, tipo, valor) SELECT organizacion_id, id, $2, $3, $4 FROM saas_runs WHERE id=$1 ON CONFLICT (run_id, clave) DO UPDATE SET valor=EXCLUDED.valor, tipo=EXCLUDED.tipo", [clave, tipo, texto]);
    },
  };
}

/** Ejecuta un run que ya está en RUNNING. Nunca lanza: deja el resultado en la base. */
export async function ejecutarRun(orgId: string, run: Run): Promise<void> {
  const actor = ACTORS[run.actor];
  let estado: Run["estado"] = "SUCCEEDED";
  let error: string | null = null;
  const datasetId = await withOrg(orgId, async (c) => {
    const id = (await c.query("INSERT INTO saas_datasets (organizacion_id, nombre) VALUES ($1,$2) RETURNING id", [orgId, `${run.actor} · ${run.id.slice(0, 8)}`])).rows[0].id as string;
    await c.query("UPDATE saas_runs SET dataset_id=$2 WHERE id=$1", [run.id, id]);
    return id;
  });
  const ctx = contextoBD(orgId, run, datasetId);
  try {
    if (!actor) throw new Error(`El actor «${run.actor}» ya no existe`);
    await ctx.log(`Inicio · ${actor.nombre}`);
    await actor.run(ctx);
    if (await ctx.abortado()) estado = "ABORTED";
  } catch (e) {
    error = (e as Error).message.slice(0, 500);
    estado = (await ctx.abortado()) ? "ABORTED" : "FAILED";
    await ctx.log(`Error: ${error}`).catch(() => {});
  }
  // El cambio de estado y los envíos de webhook van en la misma transacción: o se guardan los dos o ninguno
  await withOrg(orgId, async (c) => {
    const fin = (await c.query("UPDATE saas_runs SET estado=$2, error=$3, fin=now() WHERE id=$1 RETURNING id, actor, estado, error, stats, dataset_id", [run.id, estado, error])).rows[0];
    await encolarEnvios(c, orgId, fin);
  });
}

// ---------- Programaciones ----------
export const MAX_PROGRAMACIONES = 20;
export const FRECUENCIAS: { minutos: number; etiqueta: string }[] = [
  { minutos: 60, etiqueta: "Cada hora" },
  { minutos: 360, etiqueta: "Cada 6 horas" },
  { minutos: 720, etiqueta: "Cada 12 horas" },
  { minutos: 1440, etiqueta: "Cada día" },
  { minutos: 10080, etiqueta: "Cada semana" },
];

export type Programacion = { id: string; nombre: string | null; actor: string; input: Record<string, unknown>; cada_minutos: number; siguiente: Date; activa: boolean; creado_en: Date };

export async function crearProgramacion(orgId: string, slug: string, bruta: unknown, cadaMinutos: number, nombre: string): Promise<Programacion> {
  const { input } = validarEntrada(slug, bruta);
  if (!Number.isInteger(cadaMinutos) || cadaMinutos < 60 || cadaMinutos > 60 * 24 * 31) throw new ErrorPlataforma("La frecuencia mínima es cada hora y la máxima cada 31 días");
  return withOrg(orgId, async (c) => {
    const n = (await c.query("SELECT count(*)::int AS n FROM saas_programaciones")).rows[0].n as number;
    if (n >= MAX_PROGRAMACIONES) throw new ErrorPlataforma(`Máximo ${MAX_PROGRAMACIONES} programaciones`, 429);
    return (await c.query("INSERT INTO saas_programaciones (organizacion_id, actor, input, cada_minutos, nombre) VALUES ($1,$2,$3,$4,$5) RETURNING *", [orgId, slug, JSON.stringify(input), cadaMinutos, nombre.trim().slice(0, 80) || null])).rows[0] as Programacion;
  });
}

export const listarProgramaciones = (orgId: string) =>
  withOrg(orgId, async (c) => (await c.query("SELECT * FROM saas_programaciones ORDER BY creado_en DESC")).rows as Programacion[]);

/** Pausa o reanuda. Al reanudar, la siguiente ejecución es en el próximo minuto (no acumula las que se perdió). */
export const activarProgramacion = (orgId: string, id: string, activa: boolean) =>
  withOrg(orgId, async (c) => (await c.query("UPDATE saas_programaciones SET activa=$2, siguiente = CASE WHEN $2 THEN now() ELSE siguiente END WHERE id=$1 RETURNING id", [id, activa])).rowCount! > 0);

export const borrarProgramacion = (orgId: string, id: string) =>
  withOrg(orgId, async (c) => (await c.query("DELETE FROM saas_programaciones WHERE id=$1", [id])).rowCount! > 0);

/**
 * Lanza las programaciones vencidas de una organización. Si la anterior ejecución de una programación
 * sigue en marcha, se salta esta vuelta (no se apilan runs). Devuelve cuántos runs creó.
 */
export async function dispararProgramaciones(orgId: string): Promise<number> {
  const vencidas = await withOrg(orgId, async (c) =>
    (await c.query(
      `UPDATE saas_programaciones p SET siguiente = now() + make_interval(mins => cada_minutos)
       WHERE activa AND siguiente <= now()
       RETURNING id, actor, input,
         EXISTS (SELECT 1 FROM saas_runs r WHERE r.programacion_id = p.id AND r.estado IN ('QUEUED','RUNNING','ABORTING')) AS ocupada`
    )).rows as { id: string; actor: string; input: unknown; ocupada: boolean }[]
  );
  let n = 0;
  for (const p of vencidas) {
    if (p.ocupada) continue;
    try {
      await crearRun(orgId, p.actor, p.input, "schedule", p.id);
      n++;
    } catch (e) {
      console.error("[runs] programación", p.id, (e as Error).message);
    }
  }
  return n;
}

/** Contexto en memoria para llamadas síncronas (/api/v1/scrape, /map): sin base de datos. */
export function contextoMemoria<I>(input: I, max = 1000): { ctx: Contexto<I>; items: Record<string, unknown>[] } {
  const items: Record<string, unknown>[] = [];
  const cola: { url: string; profundidad: number }[] = [];
  const vistas = new Set<string>();
  return {
    items,
    ctx: {
      input,
      async log() {},
      async push(i) {
        if (items.length < max) items.push(i);
      },
      async pushMany(lista) {
        for (const i of lista) if (items.length < max) items.push(i);
      },
      async encolar(url, profundidad) {
        if (vistas.has(url)) return false;
        vistas.add(url);
        cola.push({ url, profundidad });
        return true;
      },
      async siguiente() {
        return cola.shift() ?? null;
      },
      async terminada() {},
      async abortado() {
        return false;
      },
      async kvSet() {},
    },
  };
}
