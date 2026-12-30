# Captia app (base)

Next.js + TypeScript + Postgres (pgvector) con login y aislamiento por organización.

## Puesta en marcha
1. `cp .env.example .env.local` y rellena `DATABASE_URL` y `AUTH_SECRET` (`openssl rand -base64 32`).
2. Las tablas `saas_*` ya están creadas en tu base (hecho desde n8n). Si hace falta repetirlo: `psql "$DATABASE_URL" -f db/schema.sql` (es idempotente).
3. Comprueba que el rol de la app no es superusuario ni tiene BYPASSRLS:
   `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;` (ambos deben ser `false`).
4. `npm install` y `npm run dev` → http://localhost:3000
5. Despliegue: ver «Despliegue en EasyPanel» más abajo.

## Qué incluye
- Registro y login (contraseñas con bcrypt, límite de intentos, sesión JWT).
- Organizaciones (agencias) con RLS en Postgres: cada una solo ve sus datos.
- Alta de competidores con validación anti-SSRF y límite por plan (free = 3).
- Cada competidor crea automáticamente una fuente `web` para los workers de scraping.
- Dashboard (`/dashboard`): tabla de empresas con precio y variación, valoración, reseñas, redes, cambios y estado de cada fuente.
- Ficha por empresa (`/dashboard/[id]`): historial de precios, métricas, alertas y formulario para añadir fuentes `producto` o `web`. La frecuencia diaria solo está disponible si el plan lo permite (`saas_planes.frecuencia_minima`).

- Buscador de negocios (`/dashboard/buscar`) con la API oficial Google Places (New). Necesita `GOOGLE_PLACES_API_KEY`. Los resultados se muestran en vivo y no se guardan (condiciones de Google). Tope: 30 búsquedas por hora y organización.
- Avisos por email de los cambios detectados (worker), si se configura `SMTP_HOST`.
- Borrado de competidores desde su ficha. Una misma web no se puede añadir dos veces en la misma organización.

## Pendiente (siguientes pasos)
- Pantallas de posicionamiento, reputación e informe.
- Alertas al móvil y pagos (Stripe).
- Rate limit en Redis si hay más de una instancia.

## Scraper propio (carpeta `worker/`)
Sin servicios externos: corre en tu servidor y escribe en las tablas `saas_snapshots`, `saas_metricas` y `saas_alertas`.

- `npm run probar -- <url>` → prueba una URL sin tocar la base de datos (descarga + extracción).
- `npm run worker` → ciclo continuo: lee las fuentes pendientes, guarda precios/valoración/reseñas y crea alertas por cambios.
- `npm test` → pruebas del extractor y de los bloqueos (servidor local falso).
- `DATABASE_URL=<base de pruebas> npx tsx worker/test-ciclo.ts` → prueba completa con base de datos.
- Despliegue: `Dockerfile.worker` (mismas variables de entorno que la app).

Al leer la portada de un competidor, busca sus páginas de producto en `sitemap.xml` (hasta `SCRAPER_MAX_PRODUCTOS`, por defecto 10) y las crea como fuentes `producto`. Si la web no tiene sitemap con productos, se añaden a mano desde la ficha.

Cómo extrae, por orden: datos estructurados JSON-LD → meta tags → selectores por tienda (`worker/selectores.ts`) → Gemini (si hay `GEMINI_API_KEY`).

Cortesía y límites (a propósito): respeta `robots.txt`, espera `SCRAPER_RETARDO_MS` entre peticiones al mismo dominio, se identifica con `SCRAPER_UA` (pon tu dominio y un contacto real) y, si una web bloquea o muestra un CAPTCHA, lo registra como `bloqueado` en `saas_fuentes.ultimo_estado` y NO insiste ni intenta esquivarlo.

Las redes sociales se detectan por los enlaces a perfiles en las fuentes de tipo `web`. La moneda, si la página la indica, se guarda en `valor_texto` de las métricas de tipo `precio`.

## Migraciones de base de datos
Si tu base de datos ya existía antes de un cambio, aplica los archivos de `db/migraciones/` **en orden, antes de desplegar la versión nueva** (todas se pueden repetir sin romper nada). Una base nueva ya los incluye en `db/schema.sql`.

| Archivo | Qué hace |
| --- | --- |
| `001_sector_competidores.sql` | Añade `saas_competidores.sector` (texto, vacío en las empresas que ya existían). Sin esta columna, el dashboard da error. |

```bash
psql "$DATABASE_URL" -f db/migraciones/001_sector_competidores.sql
```

Hay que ejecutarla con un usuario dueño de la tabla (no con `captia_user` si no es el dueño).

## Buscar empresas por sector y zona (Madrid)
En `/dashboard/buscar`, el bloque «Por sector y zona de Madrid» lista empresas reales de OpenStreetMap (datos abiertos, licencia ODbL: hay que citar «© colaboradores de OpenStreetMap»). No necesita clave. Cada empresa trae web y teléfono si OpenStreetMap los tiene; no se inventa ningún dato. Se puede vigilar una a una o «Vigilar todas» (se detiene en el límite del plan). Las respuestas se guardan una hora y hay un tope de 10 búsquedas por hora y organización, porque el servidor público de OpenStreetMap es gratuito y a veces se satura.

Por terminal: `npx tsx worker/recolectar.ts <sector> <zona> [--max=50] [--salida=f.json] [--org=<uuid>]`. Ahí además se comprueba cada web (descarta las que ya no existen) y se guarda de dónde sale cada dato.

Sectores: cafeterías, restaurantes, gimnasios, peluquerías, clínicas dentales, inmobiliarias, tiendas de ropa, librerías, hoteles, agencias de marketing. Zonas: Sol, Malasaña, Chueca, Lavapiés, Salamanca, Chamberí, Retiro, Chamartín, Arganzuela. En una prueba con 67 webs reales de 6 sectores, el scraper leyó el 76 %; el resto estaba caído, bloqueado o sin respuesta a conexiones automáticas.

### Exportar a Excel

- En el dashboard, «⬇ Exportar a Excel (CSV)» baja tus competidores con contacto, redes y estado (`/api/exportar/competidores`).
- En la búsqueda por sector y zona, el mismo botón baja la lista encontrada (`/api/exportar/busqueda?sector=…&zona=…`, máximo 10 búsquedas nuevas por hora y organización).
- El CSV va en UTF-8 con BOM y separador `;` (Excel en español lo abre bien con tildes) y neutraliza celdas que empiecen por `=`, `+`, `-`, `@` para que no se ejecuten como fórmulas.

### Lecturas sin duplicados

Cada fuente se «reclama» en la base de datos justo antes de leerla, así que si hay dos scrapers a la vez (dos réplicas, o un despliegue que solapa dos versiones) la lee solo uno. Las páginas de producto avisan por **cambio de precio**, no por cambio de texto (llevan «relacionados» que rotan solos); en las webs, el texto que se compara ignora relacionados, carruseles, carrito y banners de cookies.

## Medir cuántas webs lee bien
`npx tsx worker/medir.ts lista.txt [redes_verificadas.csv] [salida.json]` lee cada web de la lista (una por línea) sin tocar la base de datos y da un resumen: portada leída, bloqueos, redes, productos y precios. Sirve para comprobar que un cambio mejora de verdad.

Medición del 17/12/2026 sobre 40 webs reales (30 agencias de Madrid y 10 tiendas), antes y después de arreglar `robots.txt` con redirección, leer `sameAs`, buscar sitemaps declarados y en la portada, y leer con navegador las webs hechas con JavaScript:

| | Antes | Después |
| --- | --- | --- |
| Portada leída | 28 de 40 (70 %) | 35 de 40 (88 %) |
| Con alguna red detectada | 20 de 28 | 28 de 35 |
| Perfiles verificados a mano encontrados | 21 de 128 (16 %) | 29 de 128 (23 %) |

Ese último dato es un suelo: la lista verificada se hizo buscando perfiles, y muchas webs no los enlazan.

### Precisión (¿lo que saca es correcto?)
Se midió sobre 51 webs reales de negocios de Madrid (6 sectores), cruzando cada dato con una segunda fuente (OpenStreetMap, el dominio de la web) y mirando a mano los dudosos. Fallos encontrados y corregidos:

| Fallo | Antes | Ahora |
| --- | --- | --- |
| Emails con texto pegado (`info@web.comopiniones`) o de relleno (`usuario@dominio.com`) | 10 de 54 | 0 de 41 |
| Teléfonos cortados o que eran de otro país (`+62…`) | varios | filtrados: solo 9 dígitos completos (+34 / +56) |
| «Redes» que eran una publicación, un vídeo, una lista, una reseña de usuario, una vista de calle o un banner de publicidad | ~7 de 148 | 0 conocidos |

Límites que se conocen y no se resuelven solos:
- Una web con **varios locales** puede dar el teléfono de otro local (Café Angélica: Madrid y Santander).
- Una web con **teléfono de central** da ese, no el de la sucursal (Redpiso).
- El **email puede ser de la empresa propietaria** del local y no del local (Café Comercial → grupo propietario).
- Un **dominio abandonado** puede estar ocupado por otra cosa (El Toril, con publicidad de apuestas): la web es real, pero ya no es el negocio.
- La ficha de Google puede ser la de una sucursal concreta.
Por eso, la ficha muestra lo que dice la web del negocio, no una verdad contrastada.

### Navegador para webs con JavaScript (opcional)
Con `SCRAPER_NAVEGADOR=1`, si una página llega prácticamente vacía (React, Wix...), el worker la abre en Chromium y lee el resultado. Mismas reglas: robots.txt, pausa, User-Agent propio y validación anti-SSRF de cada petición; sin técnicas de camuflaje. Requiere Chrome o Chromium: en local, el Chrome instalado; en servidor, `SCRAPER_CHROME_PATH=/usr/bin/chromium` (el `Dockerfile.worker` lo instala con `--build-arg NAVEGADOR=1`, sin probar todavía).

## Tiendas que bloquean bots
Probado el 16/12/2026 con `npm run probar`:

| Web | Resultado |
| --- | --- |
| books.toscrape.com (práctica) | OK, por selectores |
| hola.coffee (Shopify, Madrid) | OK en fichas de producto, por meta tags, con moneda |
| elcorteingles.es | **Bloqueado** (HTTP 403) |
| amazon.es (ficha de producto) | HTTP 200 pero sin precio extraíble: no es una fuente fiable |

No se intenta esquivar ningún bloqueo. Alternativas legítimas para estas dos:
- **Amazon:** la API oficial del programa de Afiliados (Product Advertising API o la que la sustituya), que exige cuenta de afiliado y cumplir sus condiciones de uso y de ventas mínimas.
- **El Corte Inglés:** su programa de afiliación (feeds de producto, si los conceden) o un proveedor de datos de e-commerce con licencia (por ejemplo minderest o NielsenIQ), o un acuerdo directo.

## Despliegue en EasyPanel
Dos servicios a partir del mismo código, en la misma red que Postgres:

1. **App**: build con `Dockerfile`, puerto 3000, dominio con https.
2. **Worker**: build con `Dockerfile.worker`, sin puerto ni dominio. **Una sola réplica** (el retardo por dominio se lleva en memoria).

`.dockerignore` excluye los `.env*`: las variables se ponen en EasyPanel, no dentro de la imagen.

### Variables de entorno

| Variable | App | Worker | Por defecto | Descripción |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | obligatoria | obligatoria | — | `postgres://captia_user:...@host:5432/captia_db`. Rol sin superusuario ni BYPASSRLS. |
| `AUTH_SECRET` | obligatoria | no | — | `openssl rand -base64 32` |
| `AUTH_URL` | obligatoria | no | — | URL pública, p. ej. `https://app.tudominio.com` |
| `AUTH_TRUST_HOST` | obligatoria | no | — | `true` detrás del proxy de EasyPanel |
| `SCRAPER_UA` | no | recomendada | valor de ejemplo | User-Agent del bot. Pon tu dominio y un email de contacto reales. |
| `SCRAPER_RETARDO_MS` | no | opcional | `5000` | Espera mínima entre peticiones al mismo dominio |
| `SCRAPER_TIMEOUT_MS` | no | opcional | `20000` | Tiempo máximo por petición |
| `SCRAPER_MAX_POR_CICLO` | no | opcional | `50` | Fuentes por organización y ciclo |
| `SCRAPER_NAVEGADOR` | no | opcional | — | `1` para leer con navegador las webs hechas con JavaScript |
| `SCRAPER_CHROME_PATH` | no | con navegador, en servidor | — | Ruta de Chromium (p. ej. `/usr/bin/chromium`) |
| `SCRAPER_MAX_PRODUCTOS` | no | opcional | `10` | Productos que se descubren por competidor desde su sitemap |
| `WORKER_INTERVALO_MIN` | no | opcional | `60` | Minutos entre ciclos |
| `GEMINI_API_KEY` | no | opcional | — | Respaldo con IA cuando no se encuentra el precio |
| `GEMINI_MODEL` | no | opcional | `gemini-2.5-flash` | Modelo del respaldo con IA |
| `GOOGLE_PLACES_API_KEY` | opcional | no | — | Buscador de negocios. Pon un límite de cuota en Google Cloud. |
| `SMTP_HOST`, `SMTP_PORT` | no | opcional | —, `465` | Servidor de correo para los avisos |
| `SMTP_USER`, `SMTP_PASS` | no | opcional | — | Credenciales del correo (en Gmail, contraseña de aplicación) |
| `MAIL_FROM` | no | opcional | `SMTP_USER` | Remitente de los avisos. `AUTH_URL`, si se pone también en el worker, añade el enlace al dashboard |

No definir en producción `PERMITIR_HOSTS_PRIVADOS` (desactiva la protección anti-SSRF, es solo para pruebas) ni `SCRAPER_IGNORAR_ROBOTS`.

## Despliegue con dominio y HTTPS (para usar el MCP desde Claude en la nube)

Un cliente MCP remoto solo conecta con una URL pública **HTTPS**. Tienes dos caminos con los mismos Dockerfiles:

**A) Servidor propio (VPS con Docker)** — `docker-compose.yml` levanta app, `runs` (cola, programaciones, webhooks, redes cada 6 h), `worker` (lectura de competidores) y Caddy con certificado HTTPS automático:
1. Apunta el DNS de tu dominio (registro A) a la IP del servidor y abre los puertos 80 y 443.
2. `cp .env.produccion.example .env.produccion` y rellénalo (`DOMINIO`, `AUTH_URL`, `AUTH_SECRET`, `SCRAPER_UA` con tu dominio y email reales, claves de APIs).
3. `docker compose --env-file .env.produccion up -d --build` (añade `--profile db` si no tienes Postgres: crea el rol de la app sin superusuario ni BYPASSRLS y carga `db/schema.sql`).
4. Con una base ya existente, aplica `db/migraciones/002…006` antes de desplegar.
5. Carga los datos de Madrid una vez: `npm run censo:importar` y `npm run osm:importar` con la `DATABASE_URL` de producción.

**B) EasyPanel** — tres servicios con el mismo código: App (`Dockerfile`, puerto 3000, dominio con https), Runs (`Dockerfile.worker`, comando `npx tsx worker/runs.ts`) y Worker (`Dockerfile.worker`). Mismas variables que `.env.produccion.example`. Health check: `/api/health`.

**Comprobar desde fuera**: `deploy/comprobar.sh https://captia.tudominio.com cap_…` verifica HTTPS, salud, OpenAPI, que el MCP exige token, `initialize`, `tools/list` y la API REST. Después, en Claude Code: `claude mcp add --transport http captia https://captia.tudominio.com/api/mcp --header "Authorization: Bearer cap_…"`.

Notas: no definas `PERMITIR_HOSTS_PRIVADOS` ni `SCRAPER_IGNORAR_ROBOTS` en producción; el límite de uso (120 peticiones/min) se lleva en memoria, así que con una sola réplica de la app es exacto. Los Dockerfiles y el compose **no se han podido construir aquí (no hay Docker en esta máquina)**: lo verificado es el YAML, la sintaxis de los scripts y el script de comprobación contra la app local.

## Plataforma de scraping (estilo Apify / Firecrawl)
Consola en `/dashboard/plataforma`. Conceptos:

| Concepto | Qué es | Dónde |
| --- | --- | --- |
| **Actor** | Un scraper con entrada validada (zod) que escribe resultados en un dataset | `worker/actors/` (`web-scraper`, `web-crawler`, `web-map`, `empresas-madrid`) |
| **Run** | Una ejecución de un Actor: estado, registro, estadísticas, se puede detener | `saas_runs` |
| **Dataset** | Resultados de un run, descargables en JSON, JSONL o CSV | `saas_datasets`, `saas_dataset_items` |
| **Cola de URLs** | Cola por run sin duplicados (la usa el crawler) | `saas_cola` |
| **Clave de API** | `Authorization: Bearer cap_…`; solo se guarda su hash | `saas_tokens` |

**Poner en marcha:** aplicar `db/migraciones/002_plataforma.sql` (o `db/schema.sql`) y lanzar el ejecutor: `npm run runs` (variable `RUNS_SIMULTANEOS`, por defecto 3). Sin ese proceso los runs se quedan «En cola». Despliegue: igual que el worker, con otro comando.

**API** (todas con Bearer; 120 peticiones/min por organización):
- Estilo Firecrawl: `POST /api/v1/scrape` (síncrono, `{url, formatos:["markdown","html","links","contacto"], soloPrincipal}`), `POST /api/v1/map` (síncrono), `POST /api/v1/crawl` → `GET /api/v1/crawl/{id}` (estado `scraping|completed|failed|cancelled` y datos).
- Estilo Apify: `GET /api/v1/actors`, `POST /api/v1/actors/{slug}/runs`, `GET /api/v1/runs/{id}`, `POST /api/v1/runs/{id}/abort`, `GET /api/v1/datasets/{id}/items?format=json|jsonl|csv&offset=&limit=`.

**Nuevo Actor:** crea `worker/actors/mi-actor.ts` (esquema zod, `campos` para el formulario y `run(ctx)` con `ctx.push`, `ctx.encolar`, `ctx.abortado`…) y regístralo en `worker/actors/index.ts`. Aparece solo en la consola y en la API.

**Pruebas:** `DATABASE_URL=<base de pruebas, rol sin superusuario> PERMITIR_HOSTS_PRIVADOS=1 SCRAPER_RETARDO_MS=0 npm run test:plataforma`.

### Programaciones
`/dashboard/plataforma/programaciones` (o `POST /api/v1/schedules` con `{actor, input, cadaMinutos, nombre}`; `PATCH`/`DELETE /api/v1/schedules/{id}`). Frecuencia mínima: cada hora (máx. 20 por organización). El ejecutor (`npm run runs`) las revisa cada minuto. Si el run anterior de una programación sigue en marcha, esa vuelta se salta: no se apilan.

### Webhooks
`/dashboard/plataforma/webhooks` (o `POST /api/v1/webhooks` con `{url, eventos, actor?}`; `GET /api/v1/webhooks/{id}` lista los envíos; `POST /api/v1/webhooks/{id}/test`). Eventos: `RUN.SUCCEEDED`, `RUN.FAILED`, `RUN.ABORTED`. El envío se guarda en la misma transacción que el final del run y lo entrega el ejecutor.
- **Cuerpo:** `{evento, creado, run:{id, actor, estado, error, stats, datasetId, datasetUrl}}`.
- **Firma:** cabecera `X-Captia-Signature: t=<segundos>,v1=<hex>` con `v1 = HMAC_SHA256(secreto, t + "." + cuerpo)`. Rechaza si `t` tiene más de 5 minutos. El secreto (`whsec_…`) se muestra una sola vez al crear el webhook.
- **Reintentos:** responde con cualquier 2xx. Si falla (error, timeout de 10 s, no 2xx, o redirección, que no se sigue) se reintenta a 1, 5, 30 y 120 min; al 5.º fallo queda como `fallido`.
- **Seguridad:** la URL pasa la validación anti-SSRF al crearla y otra vez en cada envío. Máx. 10 webhooks por organización.

**Migración:** `db/migraciones/003_webhooks_programaciones.sql` (después de la 002; idempotente).

### Censo de locales de Madrid (fuente oficial)
Importa el [Censo de locales y sus actividades](https://datos.madrid.es/dataset/200085-0-censo-locales) del Ayuntamiento de Madrid (actualización diaria, licencia **CC BY 4.0**: hay que citar «Ayuntamiento de Madrid, datos.madrid.es»; el Actor ya lo añade a cada resultado). Cada local trae nombre comercial (rótulo), dirección, barrio, distrito, coordenadas, situación (Abierto, Cerrado, Baja…) y actividad económica; un local puede tener varias. **No trae web, teléfono ni email** (es un censo de locales, no de empresas): para completarlos, encadena los resultados con el Web Scraper o con otras fuentes.

1. Aplica `db/migraciones/004_censo_madrid.sql`. La tabla `saas_censo_locales` es de referencia y común a todas las organizaciones (datos públicos, sin RLS); solo la escribe el importador.
2. `npm run censo:importar` descarga en streaming (sin cargarlo en memoria) los dos ficheros del portal, unos 215 MB, y los vuelca a la base en lotes. Opciones: `--fuente=<url|fichero.csv>`, `--cp-fuente=…`, `--sin-cp` (omite el código postal) y `--max-filas=N` (para probar).
3. Es seguro repetirlo (p. ej. una vez por semana con cron): actualiza lo existente y, **solo si la carga fue completa y trae al menos la mitad de las filas que había**, retira los locales que ya no salen. Una carga cortada o sospechosa nunca borra nada. Cada carga queda registrada en `saas_censo_cargas`.
4. Si el portal cambia el formato, el importador falla con un mensaje que dice qué columnas faltan, antes de tocar datos. Si renumera los recursos, usa `--fuente`.
5. El Actor **«Censo de locales de Madrid»** filtra por actividad (sin tildes: `cafeter`, `peluquer`, `hostelería`…), nombre comercial, distrito, barrio y situación, hasta 100 000 locales por run. `GET /api/v1/censo` da el resumen y `GET /api/v1/censo?q=cafeter` lista las actividades que coinciden con su nº de locales.

Medido con una muestra real de 15 129 filas (11 597 locales): 0 descartadas, ~7 % de locales sin coordenadas en el origen. Pruebas: `DATABASE_URL=<base de pruebas> npm run test:censo`.

### Enriquecer locales con web, teléfono, email y redes
Actor **«Enriquecer locales de Madrid»** (`enriquecer-censo`): toma locales del censo (mismos filtros que el Actor del censo) y los **cruza con OpenStreetMap por nombre y distancia**. Opcionalmente lee las webs encontradas para añadir teléfonos, emails y redes. Solo fuentes abiertas; respeta `robots.txt`; no raspa Google Maps ni redes sociales (de las redes solo se guardan los enlaces que declara OSM o la propia web).

1. Aplica `db/migraciones/005_osm_poi.sql` y carga los puntos de OSM con contacto: `npm run osm:importar` (toda la ciudad, una consulta a Overpass que puede tardar varios minutos; hazlo como mucho una vez por semana). Para probar: `-- --bbox=sur,oeste,norte,este`. Las cargas por `bbox` o con menos de la mitad de lo que había nunca retiran datos.
2. Cada resultado trae `web`, `telefonos[]` (+34…), `emails[]`, `instagram|facebook|tiktok|x|youtube|linkedin` y un bloque `cruce`: `estado` (`cruzado`, `sin coincidencia`, `sin coordenadas`), `confianza` (`alta`|`media`), `distanciaM`, `similitud`, `osmNombre`, `osmUrl` y `webLeida` (`true`, `false` o el motivo por el que no se leyó). `fuentes` lleva las atribuciones.
3. **Reglas del cruce** (`src/lib/enlazar.ts`): nombre parecido (sin tildes, ignorando palabras como «bar», «hotel»…) y a ≤ 75 m; o nombre **idéntico** a ≤ 200 m. Nunca por cercanía sola, y un bar no se cruza con un hostal aunque compartan el resto del nombre. Es deliberadamente conservador: «Zara» no se cruza con «Zara Home». Revisa los de confianza `media`.
4. `leerWebs` es lento (una web nueva cada ~5 s, por cortesía con cada dominio): las cadenas que comparten web se leen una sola vez y `maxWebs` (≤ 300) pone el tope. La extracción de teléfonos de la web es conservadora (enlaces `tel:`, datos estructurados, cabecera, pie y zonas de contacto).

**Cobertura real** (muestra de 15 129 filas del censo + OSM del centro de Madrid, 6 740 puntos con contacto): hostelería en el distrito Centro, 28 % de los locales cruzados (94 de confianza alta), 77 con web y 87 con teléfono; comercio de ropa en Centro, Chamberí y Salamanca, 8 % cruzado. El resto de locales **no tiene datos de contacto en OSM**: para esos hacen falta otras fuentes (p. ej. proveedores de datos de pago). Las webs que da OSM a veces están caídas; el resultado lo anota.

**Aviso legal.** Los datos de OSM son ODbL (© colaboradores de OpenStreetMap): si publicas o redistribuyes una base derivada que los incluya, aplica «compartir igual» y hay que citar la fuente. Los emails y teléfonos de negocios, para prospección comercial, están sujetos al RGPD y a la LSSI: úsalos con base legítima, ofrece la baja y no los trates como personales.

Pruebas: `DATABASE_URL=<base de pruebas> PERMITIR_HOSTS_PRIVADOS=1 SCRAPER_RETARDO_MS=0 npm run test:enriquecer`.

### Reseñas de Google (Places API, en vivo)
Pantalla **Plataforma → Reseñas** y endpoint `POST /api/v1/resenas` con `{"consulta":"Hola Coffee Madrid","max":5}` o `{"placeId":"ChIJ…"}`. Usa la API oficial «Places API (New)» y necesita `GOOGLE_PLACES_API_KEY` (la misma del buscador de negocios; proyecto con facturación).

- **Límite de Google:** como máximo **5 reseñas por negocio** (las más relevantes). La valoración media y el total de reseñas sí son los reales. No existe vía oficial para pedir todas.
- **No se guardan.** Las condiciones de Google no permiten almacenar su contenido, así que esto **no es un Actor** (los Actors guardan en datasets): se consulta en vivo, se muestra con su atribución y se descarta. El CSV se genera en el navegador con lo que hay en pantalla. Un test comprueba que ningún código de reseñas toca la base de datos; si algún día quieres guardarlas, revisa antes los términos de Google (solo se permite guardar el place id).
- **Coste:** los campos de reseñas están en el nivel de precio alto de Places. Límite de 30 consultas/hora por organización, compartido con el buscador.
- Pruebas (Google simulado, sin clave ni base de datos): `npm run test:resenas`.

### Perfiles de redes sociales
Actor **«Perfiles de redes sociales»** (`perfiles-redes`): recibe URLs (una por línea; sirven los enlaces que devuelve «Enriquecer locales de Madrid»), las reconoce (Instagram, Facebook, TikTok, X, YouTube, LinkedIn), las normaliza, quita duplicados y descarta lo que no es un perfil (publicaciones, enlaces de compartir…). **No raspa ninguna red social** (sus condiciones lo prohíben); las métricas salen solo de APIs oficiales:

| Red | Métricas | Qué necesita |
|---|---|---|
| YouTube | suscriptores, vídeos, vistas, país, alta | `YOUTUBE_API_KEY` (gratuita, Google Cloud; 1 unidad por canal de 10 000 al día) |
| Instagram | seguidores, seguidos, publicaciones, bio, web | `INSTAGRAM_ACCESS_TOKEN` + `INSTAGRAM_USER_ID` de **tu** cuenta profesional (Graph API «business_discovery»); solo funciona con cuentas de empresa o creador, no personales |
| Facebook, TikTok, X, LinkedIn | ninguna (solo se identifica el perfil) | no hay API pública para cuentas ajenas |

Cada resultado indica `fuente` y, si no hay métricas, una `nota` con el motivo (falta de clave, cuenta personal, canal que oculta suscriptores…); nunca se rellena con ceros inventados. Pruebas con APIs simuladas: `npm run test:redes`.

## Interfaz de la plataforma (estilo playground)

`/dashboard/plataforma/*` tiene marco propio: barra lateral (Resumen, Playground, Cuenta), pestañas **Descubrir / Extraer / Rastrear**, tarjeta de entrada grande, botón «</> Código» (curl listo para copiar) y, en los resultados, vista **Resultados / JSON / Markdown** con descarga.

- **Buscar una empresa** (`/dashboard/plataforma/buscar?q=zara`): marcas y locales de Madrid (censo + OpenStreetMap) con web, teléfonos y redes; botones «Leer web» (abre el Web Scraper con la URL) y «Vigilar» (la añade a competidores). Misma búsqueda por API: `GET /api/v1/empresas?q=zara`.
- Versión de cara al cliente: `/dashboard/empresas` (misma búsqueda, sin el marco de plataforma).
- **Actividad** (`/dashboard/plataforma/actividad`): últimas 100 ejecuciones.

## Seguimiento de competidores e insights

- Ficha del competidor: «Qué ha cambiado» (`src/lib/insights.ts`: precios, seguidores, publicaciones nuevas, actividad, nota de Google), «Redes sociales» (seguidores y últimas publicaciones) y botón «Actualizar redes ahora».
- Redes: `src/lib/seguimiento.ts` usa solo APIs oficiales (YouTube, Instagram Graph). Se refrescan cada 6 h desde `npm run runs` si hay claves. Migración `006_metricas_redes.sql`.
- La lectura de webs y la detección de cambios la hace `npm run worker`. Los sitios que bloquean a programas automáticos (p. ej. zara.com responde 403) se marcan **Bloqueado**: Captia respeta el bloqueo y no lo esquiva.
- Tests: `npm run test:empresas`.

## API y servidor MCP propios

- **API REST** `/api/v1/*` con token `cap_…` (Claves de API). Especificación **OpenAPI 3.1** pública en `/api/v1/openapi.json` (impórtala en Postman/Insomnia). 120 peticiones/minuto.
- **Servidor MCP** en `POST /api/mcp` (Streamable HTTP, JSON-RPC, mismo token Bearer). Herramientas: `buscar_empresas`, `leer_web`, `mapear_sitio`, `listar_actores`, `lanzar_actor`, `estado_run`, `resultados_run`, `listar_competidores`, `consultar_resenas`. Código en `src/lib/mcp.ts`.
- Conectarlo a Claude Code: `claude mcp add --transport http captia https://TU-DOMINIO/api/mcp --header "Authorization: Bearer cap_…"`. La página `/dashboard/plataforma/api` genera estos comandos con tu dominio.
- Un cliente remoto necesita que el servidor sea accesible por HTTPS; en local sirve `http://localhost:3123/api/mcp`.
- Tests: `npm run test:mcp`.

**Pendiente:** proxies, cuotas por plan.
