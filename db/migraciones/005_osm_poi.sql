-- Puntos de interés de OpenStreetMap en Madrid con datos de contacto (web, teléfono, email, redes).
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
