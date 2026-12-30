-- Latido del worker: no pertenece a ninguna organización (es un único proceso que sirve a todas),
-- así que es una tabla global, como el censo de Madrid y OpenStreetMap. Sin RLS.
CREATE TABLE IF NOT EXISTS saas_latido_worker (
  nombre          text PRIMARY KEY,
  ultimo_latido   timestamptz NOT NULL DEFAULT now(),
  ultimo_ciclo_n  integer NOT NULL DEFAULT 0,
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);
