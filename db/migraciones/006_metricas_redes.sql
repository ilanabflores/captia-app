-- Seguimiento de redes en el tiempo: seguidores y últimas publicaciones (de APIs oficiales) en saas_metricas.
-- 'seguidores': etiqueta = red, valor_num = seguidores. 'publicaciones': etiqueta = red, valor_texto = JSON con las últimas publicaciones.
ALTER TABLE saas_metricas DROP CONSTRAINT IF EXISTS saas_metricas_tipo_check;
ALTER TABLE saas_metricas ADD CONSTRAINT saas_metricas_tipo_check
  CHECK (tipo IN ('precio','valoracion','resenas','redes','cambio','seguidores','publicaciones'));
