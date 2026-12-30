#!/usr/bin/env node
// Un solo comando para dejar la base de datos de producción lista: aplica el esquema,
// las migraciones, y carga el censo de Madrid + las empresas de la demo.
// Junta en un paso los comandos sueltos que documenta DESPLIEGUE-EASYPANEL.md (secciones 4 y 5).
//
// Uso:
//   DATABASE_URL="postgres://captia_user:<clave>@<host>:5432/captia_db" \
//     node deploy/preparar-produccion.mjs --email=correo@ya-registrado.com
//
// Requisitos antes de correrlo:
//   - El rol captia_user ya debe existir (ver sección 3 de DESPLIEGUE-EASYPANEL.md).
//   - La cuenta del --email ya debe existir: entrar a la app desplegada y registrarse primero.
//   - npm ci ya corrido (node_modules presente).
//
// Es seguro repetirlo: cada paso es idempotente (no duplica nada si se corre dos veces).

import pg from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("✗ Falta DATABASE_URL. Ejemplo:\n  DATABASE_URL=\"postgres://captia_user:...\" node deploy/preparar-produccion.mjs --email=tu@correo.com");
  process.exit(1);
}

const email = process.argv.find((a) => a.startsWith("--email="))?.slice("--email=".length);
if (!email) {
  console.error("✗ Falta --email=<correo-de-la-cuenta-ya-registrada-en-la-app>");
  process.exit(1);
}

function log(msg) {
  console.log(`\n→ ${msg}`);
}

async function aplicarEsquemaYMigraciones() {
  const c = new pg.Client({ connectionString: DATABASE_URL });
  await c.connect();

  log("Aplicando db/schema.sql");
  const esquema = readFileSync(join(RAIZ, "db/schema.sql"), "utf8");
  try {
    await c.query(esquema);
  } catch (e) {
    if (/extension "vector" is not available/i.test(e.message)) {
      console.warn(
        "  ⚠ Este Postgres no tiene la extensión pgvector instalada. Siguiendo sin ella " +
        "(la columna 'embedding' queda como texto en vez de vector — hoy no la usa ninguna " +
        "función de la app, así que no afecta nada)."
      );
      const sinVector = esquema
        .replace('CREATE EXTENSION IF NOT EXISTS vector;', "")
        .replace("vector(768)", "text");
      await c.query(sinVector);
    } else {
      throw e;
    }
  }

  const carpetaMigraciones = join(RAIZ, "db/migraciones");
  const migraciones = readdirSync(carpetaMigraciones).filter((f) => f.endsWith(".sql")).sort();
  for (const f of migraciones) {
    log(`Aplicando migración ${f}`);
    await c.query(readFileSync(join(carpetaMigraciones, f), "utf8"));
  }

  await c.end();
}

function correr(comando, args) {
  log(`Corriendo: ${comando} ${args.join(" ")}`);
  const r = spawnSync(comando, args, {
    cwd: RAIZ,
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL },
  });
  if (r.status !== 0) {
    console.error(`✗ Falló: ${comando} ${args.join(" ")}`);
    process.exit(1);
  }
}

async function main() {
  await aplicarEsquemaYMigraciones();
  console.log("✓ Esquema y migraciones al día");

  correr("npm", ["run", "censo:importar"]);
  correr("npm", ["run", "osm:importar"]);
  correr("npm", ["run", "datos:cargar", "--", `--email=${email}`, "--subir-plan"]);

  console.log(
    "\n✓ Listo. La base de datos tiene el censo de Madrid y las 50 empresas de la demo.\n" +
    "  Las fuentes recién cargadas aún no se han leído — eso lo hace el servicio Worker en su\n" +
    "  primer ciclo. Las primeras horas es normal ver pocas o ninguna alerta todavía.\n" +
    "  Para comprobar que todo responde bien: deploy/comprobar.sh https://<dominio> <clave-api>"
  );
}

main().catch((e) => {
  console.error("✗ Error:", e.message);
  process.exit(1);
});
