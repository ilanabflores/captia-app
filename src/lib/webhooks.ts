// Webhooks al terminar un run: cada envío se guarda en la base, se firma con HMAC y se reintenta con espera creciente.
import { createHmac, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { validarUrlPublica } from "@/lib/url-guard";
import { cfg } from "../../worker/config";

export const EVENTOS = ["RUN.SUCCEEDED", "RUN.FAILED", "RUN.ABORTED"] as const;
export type Evento = (typeof EVENTOS)[number] | "WEBHOOK.TEST";
export const MAX_WEBHOOKS = 10;
const ESPERAS_MIN = [1, 5, 30, 120]; // tras el intento 1, 2, 3, 4; el 5.º fallo es definitivo
export const MAX_INTENTOS = ESPERAS_MIN.length + 1;

export type Webhook = { id: string; url: string; eventos: string[]; actor: string | null; activo: boolean; creado_en: Date };
export type Envio = { id: string; evento: string; estado: string; intentos: number; codigo: number | null; error: string | null; creado_en: Date; run_id: string | null };

export class ErrorWebhook extends Error {}

export const firmar = (secreto: string, t: number, cuerpo: string) => createHmac("sha256", secreto).update(`${t}.${cuerpo}`).digest("hex");

export async function crearWebhook(orgId: string, url: string, eventos: string[], actor: string | null): Promise<{ id: string; secreto: string }> {
  let limpia: string;
  try {
    limpia = await validarUrlPublica(url, { permitirPrivados: cfg.permitirPrivados });
  } catch (e) {
    throw new ErrorWebhook(`URL no válida: ${(e as Error).message}`);
  }
  const ev = [...new Set(eventos)].filter((e): e is (typeof EVENTOS)[number] => (EVENTOS as readonly string[]).includes(e));
  if (!ev.length) throw new ErrorWebhook("Elige al menos un evento");
  const secreto = "whsec_" + randomBytes(24).toString("base64url");
  return withOrg(orgId, async (c) => {
    const n = (await c.query("SELECT count(*)::int AS n FROM saas_webhooks")).rows[0].n as number;
    if (n >= MAX_WEBHOOKS) throw new ErrorWebhook(`Máximo ${MAX_WEBHOOKS} webhooks`);
    const id = (await c.query("INSERT INTO saas_webhooks (organizacion_id, url, eventos, actor, secreto) VALUES ($1,$2,$3,$4,$5) RETURNING id", [orgId, limpia, ev, actor || null, secreto])).rows[0].id as string;
    return { id, secreto };
  });
}

export const listarWebhooks = (orgId: string) =>
  withOrg(orgId, async (c) => (await c.query("SELECT id, url, eventos, actor, activo, creado_en FROM saas_webhooks ORDER BY creado_en DESC")).rows as Webhook[]);

export const borrarWebhook = (orgId: string, id: string) => withOrg(orgId, (c) => c.query("DELETE FROM saas_webhooks WHERE id=$1", [id])) // los envíos se borran en cascada;

export const enviosDe = (orgId: string, webhookId: string, limite = 8) =>
  withOrg(orgId, async (c) => (await c.query("SELECT id, evento, estado, intentos, codigo, error, creado_en, run_id FROM saas_webhook_envios WHERE webhook_id=$1 ORDER BY creado_en DESC LIMIT $2", [webhookId, limite])).rows as Envio[]);

type RunFinal = { id: string; actor: string; estado: string; error: string | null; stats: unknown; dataset_id: string | null };

/** Dentro de la transacción del run: deja en cola un envío por cada webhook interesado en este final. */
export async function encolarEnvios(c: PoolClient, orgId: string, run: RunFinal) {
  const evento = `RUN.${run.estado}`;
  const hooks = (await c.query("SELECT id FROM saas_webhooks WHERE activo AND $1 = ANY(eventos) AND (actor IS NULL OR actor = $2)", [evento, run.actor])).rows as { id: string }[];
  const cuerpo = JSON.stringify({
    evento,
    creado: new Date().toISOString(),
    run: { id: run.id, actor: run.actor, estado: run.estado, error: run.error, stats: run.stats, datasetId: run.dataset_id, datasetUrl: run.dataset_id ? `/api/v1/datasets/${run.dataset_id}/items` : null },
  });
  for (const h of hooks) {
    await c.query("INSERT INTO saas_webhook_envios (organizacion_id, webhook_id, run_id, evento, cuerpo) VALUES ($1,$2,$3,$4,$5)", [orgId, h.id, run.id, evento, cuerpo]);
  }
}

/** Envío de prueba para comprobar que la URL responde y la firma se verifica bien. */
export async function encolarPrueba(orgId: string, webhookId: string): Promise<boolean> {
  return withOrg(orgId, async (c) => {
    const ok = (await c.query("SELECT 1 FROM saas_webhooks WHERE id=$1", [webhookId])).rowCount;
    if (!ok) return false;
    const cuerpo = JSON.stringify({ evento: "WEBHOOK.TEST", creado: new Date().toISOString(), mensaje: "Si lees esto, tu webhook funciona." });
    await c.query("INSERT INTO saas_webhook_envios (organizacion_id, webhook_id, evento, cuerpo) VALUES ($1,$2,'WEBHOOK.TEST',$3)", [orgId, webhookId, cuerpo]);
    return true;
  });
}

type Pendiente = { id: string; url: string; secreto: string; cuerpo: string; evento: string; intentos: number; activo: boolean };

/** Toma los envíos vencidos (sin que dos workers cojan el mismo) y los marca como en curso 5 minutos. */
export async function reclamarEnvios(orgId: string, max = 10): Promise<Pendiente[]> {
  return withOrg(orgId, async (c) =>
    (await c.query(
      `UPDATE saas_webhook_envios e SET siguiente_intento = now() + interval '5 minutes'
       FROM saas_webhooks w
       WHERE w.id = e.webhook_id AND e.id IN (
         SELECT id FROM saas_webhook_envios WHERE estado='pendiente' AND siguiente_intento <= now() ORDER BY siguiente_intento LIMIT $1 FOR UPDATE SKIP LOCKED)
       RETURNING e.id, w.url, w.secreto, e.cuerpo, e.evento, e.intentos, w.activo`, [max])).rows as Pendiente[]
  );
}

export async function entregar(orgId: string, p: Pendiente): Promise<void> {
  let codigo: number | null = null;
  let error: string | null = null;
  try {
    if (!p.activo) throw new Error("Webhook desactivado");
    const url = await validarUrlPublica(p.url, { permitirPrivados: cfg.permitirPrivados });
    const t = Math.floor(Date.now() / 1000);
    const r = await fetch(url, {
      method: "POST",
      redirect: "manual", // una redirección podría llevar a una red interna: se trata como fallo
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/json",
        "User-Agent": cfg.userAgent,
        "X-Captia-Event": p.evento,
        "X-Captia-Delivery": p.id,
        "X-Captia-Signature": `t=${t},v1=${firmar(p.secreto, t, p.cuerpo)}`,
      },
      body: p.cuerpo,
    });
    codigo = r.status;
    if (r.status < 200 || r.status >= 300) error = `Respondió HTTP ${r.status}`;
  } catch (e) {
    error = (e as Error).name === "TimeoutError" ? "Sin respuesta en 10 s" : (e as Error).message.slice(0, 200);
  }
  const intentos = p.intentos + 1;
  const estado = !error ? "entregado" : intentos >= MAX_INTENTOS ? "fallido" : "pendiente";
  const espera = ESPERAS_MIN[Math.min(intentos - 1, ESPERAS_MIN.length - 1)];
  await withOrg(orgId, (c) =>
    c.query("UPDATE saas_webhook_envios SET estado=$2, intentos=$3, codigo=$4, error=$5, siguiente_intento = now() + make_interval(mins => $6) WHERE id=$1", [p.id, estado, intentos, codigo, error, espera])
  );
}
