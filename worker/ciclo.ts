import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { pool, withOrg } from "../src/lib/db";
import { cfg } from "./config";
import { leerPagina } from "./leer";
import { extraerFicha, fichaVacia, unirFichas, type Ficha } from "./ficha";
import { descubrirProductos } from "./descubrir";
import { avisarPorEmail, type Aviso } from "./correo";
import { detectarRedes, extraerProducto, textoLimpio } from "./extract";
import { resumirCambio } from "./cambio";

type Fuente = { id: string; url: string; tipo: string; competidor_id: string };

/** ¿Esta fuente es la portada del competidor? Y cuántos productos tiene ya. */
async function infoPortada(orgId: string, f: Fuente): Promise<{ esPortada: boolean; productos: number }> {
  const info = await withOrg(orgId, async (c) =>
    (
      await c.query(
        `SELECT web, (SELECT count(*)::int FROM saas_fuentes WHERE competidor_id = k.id AND tipo = 'producto') AS n
         FROM saas_competidores k WHERE id = $1`,
        [f.competidor_id]
      )
    ).rows[0]
  );
  return { esPortada: !!info && info.web === f.url, productos: info?.n ?? 0 };
}

/** Lee una fuente y guarda el resultado. Devuelve las fuentes de producto nuevas que haya descubierto. */
async function procesar(orgId: string, f: Fuente, avisos: Aviso[]): Promise<Fuente[]> {
  const detectados: Aviso[] = [];
  const r = await leerPagina(f.url);
  // Antes de abrir la transacción: son descargas y pueden tardar
  const portada = r.estado === "ok" && f.tipo === "web" ? await infoPortada(orgId, f) : { esPortada: false, productos: 0 };
  const descubiertas =
    r.estado === "ok" && portada.esPortada && portada.productos < cfg.maxProductos ? await descubrirProductos(f.url, cfg.maxProductos, r.html) : [];
  let ficha: Ficha | null = null;
  let paginaTarifas: string | null = null;
  if (r.estado === "ok" && portada.esPortada) {
    const h = extraerFicha(r.html, r.urlFinal);
    ficha = h.ficha;
    paginaTarifas = h.paginaTarifas;
    // Si la portada no trae contacto, se mira su página de contacto (una petición más)
    if (h.paginaContacto && !ficha.telefonos.length && !ficha.emails.length) {
      const c2 = await leerPagina(h.paginaContacto);
      if (c2.estado === "ok") ficha = unirFichas(ficha, extraerFicha(c2.html, c2.urlFinal).ficha);
    }
  }
  const nuevas: Fuente[] = [];

  await withOrg(orgId, async (c: PoolClient) => {
    if (r.estado !== "ok") {
      await c.query(
        "UPDATE saas_fuentes SET ultima_ejecucion = now(), ultimo_estado = $2, ultimo_error = $3 WHERE id = $1",
        [f.id, r.estado, r.motivo]
      );
      return;
    }

    // 1) Detección de cambios en el contenido de la página
    const texto = textoLimpio(r.html);
    const hash = createHash("sha256").update(texto).digest("hex");
    const previo = await c.query(
      "SELECT contenido_hash, contenido_texto FROM saas_snapshots WHERE fuente_id = $1 ORDER BY capturado_en DESC LIMIT 1",
      [f.id]
    );
    await c.query(
      "INSERT INTO saas_snapshots (organizacion_id, fuente_id, contenido_hash, contenido_texto) VALUES ($1,$2,$3,$4)",
      [orgId, f.id, hash, texto]
    );
    if (f.tipo === "web" && previo.rowCount && previo.rows[0].contenido_hash !== hash) {
      const insight = resumirCambio(previo.rows[0].contenido_texto ?? "", texto);
      await c.query(
        "INSERT INTO saas_alertas (organizacion_id, fuente_id, descripcion) VALUES ($1,$2,$3)",
        [orgId, f.id, insight]
      );
      detectados.push({ competidorId: f.competidor_id, descripcion: insight });
      await c.query(
        "INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, valor_texto) VALUES ($1,$2,'cambio',$3)",
        [orgId, f.competidor_id, insight]
      );
    }

    // Productos encontrados en el sitemap: se crean en la misma transacción que el estado de la portada
    if (descubiertas.length) {
      const actuales = await c.query("SELECT url FROM saas_fuentes WHERE competidor_id = $1 AND tipo = 'producto'", [f.competidor_id]);
      const conocidas = new Set(actuales.rows.map((x) => x.url));
      for (const url of descubiertas) {
        if (conocidas.size >= cfg.maxProductos) break;
        if (conocidas.has(url)) continue;
        const ins = await c.query(
          "INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url) VALUES ($1,$2,'producto',$3) RETURNING id, url, tipo, competidor_id",
          [orgId, f.competidor_id, url]
        );
        conocidas.add(url);
        nuevas.push(ins.rows[0] as Fuente);
      }
    }

    // Ficha del negocio (qué hace, servicios, contacto) y su página de tarifas, que se vigila como una fuente más
    if (ficha && !fichaVacia(ficha)) {
      // Solo se reemplaza la ficha leída por el scraper; el análisis con IA (origen informado) se conserva
      await c.query("DELETE FROM saas_analisis WHERE competidor_id = $1 AND origen IS NULL", [f.competidor_id]);
      await c.query(
        "INSERT INTO saas_analisis (organizacion_id, competidor_id, propuesta_valor, servicios) VALUES ($1,$2,$3,$4)",
        [orgId, f.competidor_id, ficha.descripcion, JSON.stringify(ficha)]
      );
    }
    if (paginaTarifas) {
      const ya = await c.query("SELECT 1 FROM saas_fuentes WHERE competidor_id = $1 AND url = $2", [f.competidor_id, paginaTarifas]);
      if (!ya.rowCount) {
        const ins = await c.query(
          "INSERT INTO saas_fuentes (organizacion_id, competidor_id, tipo, url) VALUES ($1,$2,'web',$3) RETURNING id, url, tipo, competidor_id",
          [orgId, f.competidor_id, paginaTarifas]
        );
        nuevas.push(ins.rows[0] as Fuente);
      }
    }

    // 2) Redes sociales enlazadas (solo se guarda si es la primera vez o si han cambiado)
    if (f.tipo === "web") {
      const redes = detectarRedes(r.html);
      if (Object.keys(redes).length) {
        const json = JSON.stringify(redes);
        const ant = await c.query(
          "SELECT valor_texto FROM saas_metricas WHERE competidor_id=$1 AND tipo='redes' ORDER BY capturado_en DESC LIMIT 1",
          [f.competidor_id]
        );
        if (ant.rows[0]?.valor_texto !== json) {
          await c.query(
            "INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, valor_texto) VALUES ($1,$2,'redes',$3)",
            [orgId, f.competidor_id, json]
          );
        }
      }
    }

    // 3) Datos de producto (precio, valoración, reseñas)
    let metodo = "—";
    if (f.tipo === "producto") {
      const p = await extraerProducto(r.html, r.urlFinal);
      metodo = p.metodo;
      if (p.precio != null) {
        const ant = await c.query(
          "SELECT valor_num FROM saas_metricas WHERE competidor_id=$1 AND tipo='precio' AND etiqueta IS NOT DISTINCT FROM $2 ORDER BY capturado_en DESC LIMIT 1",
          [f.competidor_id, p.nombre ?? null]
        );
        // En las filas de precio, valor_texto guarda la moneda (EUR, CLP...) si la página la indica
        const ins = (tipo: string, etiqueta: string | null, v: number, texto: string | null = null) =>
          c.query(
            "INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, etiqueta, valor_num, valor_texto) VALUES ($1,$2,$3,$4,$5,$6)",
            [orgId, f.competidor_id, tipo, etiqueta, v, texto]
          );
        await ins("precio", p.nombre ?? null, p.precio, p.moneda ?? null);
        if (p.valoracion != null) await ins("valoracion", null, p.valoracion);
        if (p.resenas != null) await ins("resenas", null, p.resenas);
        const antes = ant.rows[0]?.valor_num != null ? Number(ant.rows[0].valor_num) : null;
        if (antes != null && antes !== p.precio) {
          const desc = `El precio de "${p.nombre ?? "producto"}" cambió de ${antes} a ${p.precio}`;
          await c.query("INSERT INTO saas_alertas (organizacion_id, fuente_id, descripcion) VALUES ($1,$2,$3)", [orgId, f.id, desc]);
          detectados.push({ competidorId: f.competidor_id, descripcion: desc });
          await c.query(
            "INSERT INTO saas_metricas (organizacion_id, competidor_id, tipo, valor_texto) VALUES ($1,$2,'cambio',$3)",
            [orgId, f.competidor_id, desc]
          );
        }
      }
    }
    await c.query(
      "UPDATE saas_fuentes SET ultima_ejecucion = now(), ultimo_estado = 'ok', ultimo_error = $2 WHERE id = $1",
      [f.id, metodo === "ninguno" ? "Página leída pero no se encontró un precio" : null]
    );
  });
  // Solo después de confirmar la transacción
  avisos.push(...detectados);
  return nuevas;
}

/**
 * «Reclama» la fuente: solo un proceso puede leerla cada vez. Si hay dos scrapers a la vez (dos réplicas,
 * un despliegue que solapa versiones), el segundo ve que ya la leyó el primero y la salta: sin lecturas dobles ni avisos repetidos.
 */
async function reclamar(orgId: string, f: Fuente): Promise<boolean> {
  return withOrg(orgId, async (c) => {
    const r = await c.query(
      `UPDATE saas_fuentes SET ultima_ejecucion = now()
       WHERE id = $1 AND activa
         AND (ultima_ejecucion IS NULL
              OR ultima_ejecucion < now() - (CASE frecuencia WHEN 'diaria' THEN interval '1 day' ELSE interval '7 days' END))`,
      [f.id]
    );
    return r.rowCount === 1;
  });
}

export async function ejecutarCiclo() {
  const orgs = (await pool.query("SELECT id FROM saas_organizaciones")).rows as { id: string }[];
  let total = 0;
  for (const { id: orgId } of orgs) {
    const fuentes = await withOrg(orgId, async (c) =>
      (
        await c.query(
          `SELECT id, url, tipo, competidor_id FROM saas_fuentes
           WHERE activa AND tipo IN ('web','producto')
             AND (ultima_ejecucion IS NULL
                  OR ultima_ejecucion < now() - (CASE frecuencia WHEN 'diaria' THEN interval '1 day' ELSE interval '7 days' END))
           ORDER BY ultima_ejecucion NULLS FIRST
           LIMIT $1`,
          [cfg.maxPorCiclo]
        )
      ).rows as Fuente[]
    );
    const avisos: Aviso[] = [];
    // Los productos descubiertos se añaden a la cola y se leen en este mismo ciclo
    for (const f of fuentes) {
      try {
        if (!(await reclamar(orgId, f))) continue; // otro scraper ya la ha leído
        fuentes.push(...(await procesar(orgId, f, avisos)));
        total++;
      } catch (e) {
        // reclamar() ya marcó ultima_ejecucion: si no se deja un estado, la fuente queda "en el aire"
        // (no vuelve a intentarse hasta dentro de una semana y la ficha no explica por qué). Se dejan
        // ambas cosas siempre, aunque la propia actualización de abajo fallara.
        console.error(`[worker] error en fuente ${f.id}:`, (e as Error).message);
        try {
          await withOrg(orgId, (c) =>
            c.query("UPDATE saas_fuentes SET ultimo_estado = 'error', ultimo_error = $2 WHERE id = $1", [f.id, (e as Error).message.slice(0, 300)])
          );
        } catch (e2) {
          console.error(`[worker] además, no se pudo guardar el estado de error de ${f.id}:`, (e2 as Error).message);
        }
      }
    }
    if (avisos.length) {
      try {
        const filas = await withOrg(orgId, async (c) => (await c.query("SELECT id, nombre FROM saas_competidores")).rows);
        await avisarPorEmail(orgId, avisos, new Map(filas.map((r) => [r.id, r.nombre])));
      } catch (e) {
        console.error("[worker] no se pudieron preparar los avisos por email:", (e as Error).message);
      }
    }
  }
  return total;
}
