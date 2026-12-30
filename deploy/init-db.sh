#!/bin/sh
# Se ejecuta una sola vez al crear el volumen de Postgres (--profile db): crea el rol de la app SIN superusuario ni BYPASSRLS y carga el esquema.
set -e
psql -v ON_ERROR_STOP=1 -U postgres -d captia_db <<SQL
CREATE ROLE captia_user LOGIN PASSWORD '${CAPTIA_APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT ALL ON SCHEMA public TO captia_user;
SQL
# El esquema lo crea captia_user: así es dueño de las tablas y FORCE ROW LEVEL SECURITY le afecta como a cualquier rol de la app.
psql -v ON_ERROR_STOP=1 -U captia_user -d captia_db -f /schema.sql
