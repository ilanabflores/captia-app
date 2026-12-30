-- Censo de locales y sus actividades del Ayuntamiento de Madrid (datos.madrid.es, licencia CC BY 4.0).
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
