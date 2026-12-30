-- Plataforma de scraping (estilo Apify/Firecrawl): ejecuciones, datasets, cola de URLs, tokens y programaciones.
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
