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
