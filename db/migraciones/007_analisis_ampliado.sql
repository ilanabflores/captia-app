-- Análisis de la web hecho con IA: se guardan también el resumen, las tecnologías y su origen.
ALTER TABLE saas_analisis ADD COLUMN IF NOT EXISTS resumen     text;
ALTER TABLE saas_analisis ADD COLUMN IF NOT EXISTS tecnologias text;
ALTER TABLE saas_analisis ADD COLUMN IF NOT EXISTS origen      text;
