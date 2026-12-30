-- Guarda el sector de cada competidor (cafeterías, gimnasios...) para poder filtrar por él.
-- Seguro de repetir: no hace nada si la columna ya existe. Las filas actuales quedan con sector NULL.
ALTER TABLE saas_competidores ADD COLUMN IF NOT EXISTS sector text;
