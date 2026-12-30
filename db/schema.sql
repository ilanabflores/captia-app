-- Captia SaaS · esquema multi-tenant para PostgreSQL + pgvector
-- Ejecutar con un usuario con permisos de creación (p. ej. captia_user) sobre la base captia_db.
-- NOTA: las tablas ya existentes del prototipo (empresas, scraping_webs, analisis_ia, ...) no se tocan:
-- este esquema usa el prefijo saas_ para convivir con ellas.

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------- Planes ----------
CREATE TABLE IF NOT EXISTS saas_planes (
  nombre              text PRIMARY KEY,
  max_competidores    int  NOT NULL,
  frecuencia_minima   text NOT NULL  -- 'diaria' | 'semanal'
);
INSERT INTO saas_planes (nombre, max_competidores, frecuencia_minima) VALUES
  ('free', 3, 'semanal'),
  ('pro', 50, 'diaria'),
  ('agency', 300, 'diaria')
ON CONFLICT (nombre) DO NOTHING;

-- ---------- Organizaciones y usuarios (sin RLS: se consultan en el login) ----------
CREATE TABLE IF NOT EXISTS saas_organizaciones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre     text NOT NULL,
  plan       text NOT NULL DEFAULT 'free' REFERENCES saas_planes(nombre),
  creado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_usuarios (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  email            text NOT NULL UNIQUE,
  password_hash    text NOT NULL,
  nombre           text,
  rol              text NOT NULL DEFAULT 'owner',
  creado_en        timestamptz NOT NULL DEFAULT now()
);

-- ---------- Tablas por cliente (con RLS) ----------
CREATE TABLE IF NOT EXISTS saas_marcas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  nombre           text NOT NULL,
  sector           text,
  web              text,
  creado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_competidores (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  marca_id         uuid REFERENCES saas_marcas(id) ON DELETE CASCADE,
  nombre           text NOT NULL,
  sector           text,
  web              text,
  creado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_fuentes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id   uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  competidor_id     uuid NOT NULL REFERENCES saas_competidores(id) ON DELETE CASCADE,
  tipo              text NOT NULL CHECK (tipo IN ('web','resenas','instagram','facebook','linkedin','tiktok','x','youtube')),
  url               text NOT NULL,
  frecuencia        text NOT NULL DEFAULT 'semanal' CHECK (frecuencia IN ('diaria','semanal')),
  activa            boolean NOT NULL DEFAULT true,
  ultima_ejecucion  timestamptz
);

CREATE TABLE IF NOT EXISTS saas_snapshots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  fuente_id        uuid NOT NULL REFERENCES saas_fuentes(id) ON DELETE CASCADE,
  contenido_hash   text NOT NULL,
  contenido_texto  text,
  capturado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_alertas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  fuente_id        uuid NOT NULL REFERENCES saas_fuentes(id) ON DELETE CASCADE,
  descripcion      text NOT NULL,
  revisada         boolean NOT NULL DEFAULT false,
  creada_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_analisis (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id   uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  competidor_id     uuid NOT NULL REFERENCES saas_competidores(id) ON DELETE CASCADE,
  propuesta_valor   text,
  servicios         text,
  embedding         vector(768),
  creado_en         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comp_org      ON saas_competidores(organizacion_id);
CREATE INDEX IF NOT EXISTS idx_fuentes_org   ON saas_fuentes(organizacion_id);
CREATE INDEX IF NOT EXISTS idx_snap_fuente   ON saas_snapshots(fuente_id, capturado_en DESC);
CREATE INDEX IF NOT EXISTS idx_alertas_org   ON saas_alertas(organizacion_id, creada_en DESC);

-- ---------- Row Level Security: cada organización solo ve lo suyo ----------
-- La app fija app.org_id en cada transacción (ver src/lib/db.ts → withOrg).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['saas_marcas','saas_competidores','saas_fuentes','saas_snapshots','saas_alertas','saas_analisis']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS aislamiento_org ON %I', t);
    EXECUTE format(
      'CREATE POLICY aislamiento_org ON %I
         USING (organizacion_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)
         WITH CHECK (organizacion_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
-- Importante: el rol que usa la app NO debe ser superusuario ni tener BYPASSRLS.
-- El worker de scraping recorre las organizaciones (tabla sin RLS) y fija app.org_id en cada una,
-- así que usa el mismo rol y respeta el mismo aislamiento.

-- ---------- Resultados del scraping ----------
ALTER TABLE saas_fuentes ADD COLUMN IF NOT EXISTS ultimo_estado text;   -- ok | bloqueado | robots | error
ALTER TABLE saas_fuentes ADD COLUMN IF NOT EXISTS ultimo_error  text;
ALTER TABLE saas_fuentes DROP CONSTRAINT IF EXISTS saas_fuentes_tipo_check;
ALTER TABLE saas_fuentes ADD CONSTRAINT saas_fuentes_tipo_check
  CHECK (tipo IN ('web','producto','resenas','instagram','facebook','linkedin','tiktok','x','youtube'));

CREATE TABLE IF NOT EXISTS saas_metricas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  competidor_id    uuid NOT NULL REFERENCES saas_competidores(id) ON DELETE CASCADE,
  tipo             text NOT NULL CHECK (tipo IN ('precio','valoracion','resenas','redes','cambio')),
  etiqueta         text,
  valor_num        numeric,
  valor_texto      text,
  capturado_en     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_metricas_comp ON saas_metricas(competidor_id, tipo, capturado_en DESC);

ALTER TABLE saas_metricas ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_metricas FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS aislamiento_org ON saas_metricas;
CREATE POLICY aislamiento_org ON saas_metricas
  USING (organizacion_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organizacion_id = NULLIF(current_setting('app.org_id', true), '')::uuid);

-- ---------- Plataforma de scraping (migración 002) ----------
CREATE TABLE IF NOT EXISTS saas_datasets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  nombre           text,
  creado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_dataset_items (
  id               bigserial PRIMARY KEY,
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  dataset_id       uuid NOT NULL REFERENCES saas_datasets(id) ON DELETE CASCADE,
  datos            jsonb NOT NULL,
  creado_en        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_items_dataset ON saas_dataset_items(dataset_id, id);

CREATE TABLE IF NOT EXISTS saas_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  actor            text NOT NULL,
  input            jsonb NOT NULL DEFAULT '{}',
  estado           text NOT NULL DEFAULT 'QUEUED' CHECK (estado IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','ABORTING','ABORTED')),
  origen           text NOT NULL DEFAULT 'ui',          -- ui | api | schedule
  dataset_id       uuid REFERENCES saas_datasets(id) ON DELETE SET NULL,
  error            text,
  stats            jsonb NOT NULL DEFAULT '{}',          -- {paginas, items, fallos}
  log              text NOT NULL DEFAULT '',
  creado_en        timestamptz NOT NULL DEFAULT now(),
  inicio           timestamptz,
  fin              timestamptz
);
CREATE INDEX IF NOT EXISTS idx_runs_org ON saas_runs(organizacion_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_runs_cola ON saas_runs(estado) WHERE estado IN ('QUEUED','RUNNING','ABORTING');

-- Cola de URLs de un run (como la «request queue» de Apify): sin duplicados por run.
CREATE TABLE IF NOT EXISTS saas_cola (
  id               bigserial PRIMARY KEY,
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  run_id           uuid NOT NULL REFERENCES saas_runs(id) ON DELETE CASCADE,
  url              text NOT NULL,
  profundidad      int NOT NULL DEFAULT 0,
  estado           text NOT NULL DEFAULT 'pending' CHECK (estado IN ('pending','handled','failed')),
  UNIQUE (run_id, url)
);
CREATE INDEX IF NOT EXISTS idx_cola_run ON saas_cola(run_id, estado, id);

-- Almacén clave-valor por run (como el «key-value store»): ficheros, capturas, estado.
CREATE TABLE IF NOT EXISTS saas_kv (
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  run_id           uuid NOT NULL REFERENCES saas_runs(id) ON DELETE CASCADE,
  clave            text NOT NULL,
  tipo             text NOT NULL DEFAULT 'application/json',
  valor            text NOT NULL,
  PRIMARY KEY (run_id, clave)
);

CREATE TABLE IF NOT EXISTS saas_tokens (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  nombre           text NOT NULL,
  prefijo          text NOT NULL,
  hash             text NOT NULL UNIQUE,                 -- sha256 del token; el token solo se muestra al crearlo
  creado_en        timestamptz NOT NULL DEFAULT now(),
  ultimo_uso       timestamptz
);

CREATE TABLE IF NOT EXISTS saas_programaciones (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  actor            text NOT NULL,
  input            jsonb NOT NULL DEFAULT '{}',
  cada_minutos     int NOT NULL CHECK (cada_minutos >= 60),
  siguiente        timestamptz NOT NULL DEFAULT now(),
  activa           boolean NOT NULL DEFAULT true,
  creado_en        timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['saas_datasets','saas_dataset_items','saas_runs','saas_cola','saas_kv','saas_programaciones']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS aislamiento_org ON %I', t);
    EXECUTE format(
      'CREATE POLICY aislamiento_org ON %I
         USING (organizacion_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)
         WITH CHECK (organizacion_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- saas_tokens no tiene RLS (como saas_usuarios): se consulta al autenticar la API, antes de conocer la organización.
-- La app siempre filtra por organizacion_id al listarlos o borrarlos.

-- ---------- Webhooks y programaciones (migración 003) ----------
-- Webhooks al terminar un run y programaciones sin solapes.
ALTER TABLE saas_programaciones ADD COLUMN IF NOT EXISTS nombre text;
ALTER TABLE saas_runs ADD COLUMN IF NOT EXISTS programacion_id uuid REFERENCES saas_programaciones(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_runs_prog ON saas_runs(programacion_id) WHERE programacion_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS saas_webhooks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  url              text NOT NULL,
  eventos          text[] NOT NULL,                       -- RUN.SUCCEEDED | RUN.FAILED | RUN.ABORTED
  actor            text,                                  -- null = todos los actors
  secreto          text NOT NULL,                         -- firma HMAC de cada envío
  activo           boolean NOT NULL DEFAULT true,
  creado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saas_webhook_envios (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id   uuid NOT NULL REFERENCES saas_organizaciones(id) ON DELETE CASCADE,
  webhook_id        uuid NOT NULL REFERENCES saas_webhooks(id) ON DELETE CASCADE,
  run_id            uuid REFERENCES saas_runs(id) ON DELETE SET NULL,
  evento            text NOT NULL,
  cuerpo            text NOT NULL,
  estado            text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','entregado','fallido')),
  intentos          int NOT NULL DEFAULT 0,
  codigo            int,
  error             text,
  siguiente_intento timestamptz NOT NULL DEFAULT now(),
  creado_en         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_envios_pend ON saas_webhook_envios(siguiente_intento) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_envios_hook ON saas_webhook_envios(webhook_id, creado_en DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['saas_webhooks','saas_webhook_envios']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS aislamiento_org ON %I', t);
    EXECUTE format(
      'CREATE POLICY aislamiento_org ON %I
         USING (organizacion_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)
         WITH CHECK (organizacion_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- ---------- Censo de locales de Madrid (migración 004) ----------
-- Tabla de REFERENCIA común a todas las organizaciones (datos públicos): sin RLS. Solo la escribe el importador
-- (npm run censo:importar); las organizaciones la consultan a través del Actor «censo-madrid».
CREATE TABLE IF NOT EXISTS saas_censo_locales (
  id_local     bigint NOT NULL,
  id_epigrafe  text   NOT NULL,                 -- un local puede tener varias actividades (una fila cada una)
  rotulo       text,                            -- nombre comercial del local (no la razón social)
  distrito     text,
  distrito_n   text,                            -- minúsculas y sin tildes, para filtrar
  barrio       text,
  direccion    text,
  cod_postal   text,
  lat          double precision,
  lon          double precision,
  situacion    text,                            -- Abierto | Cerrado | Baja | …
  seccion      text,
  division_id  text,
  division     text,
  epigrafe     text,
  texto_n      text,                            -- epígrafe + división + sección, sin tildes, para buscar
  rotulo_n     text,
  carga        timestamptz NOT NULL,            -- carga que la vio por última vez (para retirar los locales que ya no salen)
  PRIMARY KEY (id_local, id_epigrafe)
);
CREATE INDEX IF NOT EXISTS idx_censo_distrito  ON saas_censo_locales (distrito_n, situacion);
CREATE INDEX IF NOT EXISTS idx_censo_division  ON saas_censo_locales (division_id);
CREATE INDEX IF NOT EXISTS idx_censo_carga     ON saas_censo_locales (carga);

CREATE TABLE IF NOT EXISTS saas_censo_cargas (
  id        bigserial PRIMARY KEY,
  inicio    timestamptz NOT NULL DEFAULT now(),
  fin       timestamptz,
  fuente    text NOT NULL,
  filas     int NOT NULL DEFAULT 0,
  retiradas int NOT NULL DEFAULT 0,
  estado    text NOT NULL DEFAULT 'en curso' CHECK (estado IN ('en curso','completa','parcial','fallida')),
  error     text
);

-- ---------- OpenStreetMap: puntos con contacto en Madrid (migración 005) ----------
-- Tabla de REFERENCIA común (datos abiertos ODbL: © colaboradores de OpenStreetMap): sin RLS.
-- La escribe el importador (npm run osm:importar); el Actor «enriquecer-censo» la usa para completar los locales del censo.
CREATE TABLE IF NOT EXISTS saas_osm_poi (
  osm_tipo    text   NOT NULL,                  -- node | way | relation
  osm_id      bigint NOT NULL,
  nombre      text   NOT NULL,
  nombre_n    text   NOT NULL,                  -- minúsculas y sin tildes
  categoria   text,                             -- amenity / shop / tourism / office / leisure…
  lat         double precision NOT NULL,
  lon         double precision NOT NULL,
  web         text,
  telefono    text,                             -- normalizado: +34XXXXXXXXX (varios separados por «;»)
  email       text,
  redes       jsonb NOT NULL DEFAULT '{}',      -- {instagram: url, facebook: url…}
  direccion   text,
  cod_postal  text,
  carga       timestamptz NOT NULL,
  PRIMARY KEY (osm_tipo, osm_id)
);
CREATE INDEX IF NOT EXISTS idx_osm_poi_lat ON saas_osm_poi (lat, lon);
CREATE INDEX IF NOT EXISTS idx_osm_poi_carga ON saas_osm_poi (carga);

CREATE TABLE IF NOT EXISTS saas_osm_cargas (
  id        bigserial PRIMARY KEY,
  inicio    timestamptz NOT NULL DEFAULT now(),
  fin       timestamptz,
  fuente    text NOT NULL,
  elementos int NOT NULL DEFAULT 0,
  guardados int NOT NULL DEFAULT 0,
  retirados int NOT NULL DEFAULT 0,
  estado    text NOT NULL DEFAULT 'en curso' CHECK (estado IN ('en curso','completa','parcial','fallida')),
  error     text
);

-- ---------- Seguimiento de redes (migración 006) ----------
ALTER TABLE saas_metricas DROP CONSTRAINT IF EXISTS saas_metricas_tipo_check;
ALTER TABLE saas_metricas ADD CONSTRAINT saas_metricas_tipo_check
  CHECK (tipo IN ('precio','valoracion','resenas','redes','cambio','seguidores','publicaciones'));
