# Desplegar Captia en EasyPanel — guía para quien tiene el acceso

Esta guía la escribí yo (la IA) porque quien desarrolló el proyecto no tiene acceso a EasyPanel.
Nadie la ha corrido todavía contra un EasyPanel real: cada paso está verificado contra la documentación
del propio proyecto (`README.md`) y contra una base de datos Postgres normal en local, pero no contra
EasyPanel en sí. Si algo no encaja exactamente con la interfaz de EasyPanel, el `README.md` del proyecto
(sección «Despliegue en EasyPanel») tiene el detalle completo de variables y servicios.

## 1. Los tres servicios
Mismo código, tres builds distintos, en la misma red que el Postgres:

| Servicio | Build | Comando | Puerto / dominio |
| --- | --- | --- | --- |
| **App** | `Dockerfile` | (el por defecto de la imagen) | 3000, con dominio y HTTPS |
| **Runs** | `Dockerfile.worker` | `npx tsx worker/runs.ts` | sin puerto |
| **Worker** | `Dockerfile.worker` | (el por defecto) | sin puerto — **una sola réplica** (ver nota abajo) |

Sin el servicio **Runs** los scrapers manuales y programados se quedan «En cola» para siempre.
Sin el servicio **Worker** las empresas seguidas nunca se vuelven a leer.

**Importante — activar "Auto Deploy" en los tres**: por defecto, si después se sube una corrección al
repositorio de GitHub, el servidor se queda con la versión vieja hasta que alguien entre a EasyPanel y le
dé "Rebuild" a mano. Casi todos los paneles como EasyPanel tienen una opción (suele llamarse "Auto Deploy"
o "Watch Paths") para que, en vez de eso, cada actualización en GitHub reconstruya el servicio solo. Vale
la pena activarla en los tres servicios al crearlos, para no tener que acordarse de reconstruir a mano
cada vez que se corrija algo.

**Importante — por qué solo una réplica del worker:** el límite de "no más de una petición cada
`SCRAPER_RETARDO_MS` (5 s) al mismo dominio" se guarda en memoria de cada proceso
(`worker/fetcher.ts`). Con dos réplicas, cada una tiene su propio contador — dos fuentes del mismo
competidor podrían leerse casi a la vez, sin el margen de cortesía que este proyecto promete respetar.
Para usar más de una réplica de verdad, ese contador tendría que vivir en la base de datos, compartido
entre procesos — no implementado todavía.

## 2. Variables de entorno
Mismas para los tres servicios salvo que se indique lo contrario. El detalle completo (valores por
defecto, cuáles son solo del worker) está en `README.md` → «Variables de entorno». Las imprescindibles:

```
DATABASE_URL=postgres://captia_user:<clave>@<host-postgres-easypanel>:5432/captia_db
AUTH_SECRET=<generar con: openssl rand -base64 32>      # solo App
AUTH_URL=https://<dominio-de-la-app>                      # solo App
AUTH_TRUST_HOST=true                                       # solo App, detrás del proxy de EasyPanel
SCRAPER_UA=CaptiaBot/1.0 (+https://<tu-dominio>/bot; <email-real-de-contacto>)   # recomendada, Worker
```

Opcionales (sin ellas esas secciones de la app simplemente no traen datos, nada se rompe):
`GOOGLE_PLACES_API_KEY`, `YOUTUBE_API_KEY`, `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_USER_ID`.

**Nunca definir en producción:** `PERMITIR_HOSTS_PRIVADOS` (desactiva la protección contra SSRF) ni
`SCRAPER_IGNORAR_ROBOTS`.

## 3. El rol de la base de datos
El rol de la app (`captia_user` arriba) **no debe ser superusuario ni tener BYPASSRLS** — así la
separación entre organizaciones (RLS) funciona de verdad. Si el Postgres de EasyPanel se crea desde
cero, como superusuario:

```sql
CREATE ROLE captia_user LOGIN PASSWORD '<clave>' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT ALL ON SCHEMA public TO captia_user;
```

(Es exactamente lo que hace `deploy/init-db.sh` cuando se usa el perfil `db` del `docker-compose.yml`
en vez del Postgres propio de EasyPanel.)

## 4. Cargar el esquema y los datos — un solo comando
Hay un script que hace todo esto de una vez: aplica `db/schema.sql`, las migraciones `001` a `008` en
orden (todo idempotente — repetirlo no hace daño), y carga el censo de Madrid, OpenStreetMap y las 50
empresas de la demo.

**Antes de correrlo**: entrar a la app ya desplegada y crear una cuenta (registrarse normal) — el script
necesita ese correo para asociarle las empresas de la demo.

```bash
DATABASE_URL="postgres://captia_user:<clave>@<host>:5432/captia_db" \
  node deploy/preparar-produccion.mjs --email=<correo-de-la-cuenta-recién-creada>
```

Qué hace, en orden:
1. Aplica `db/schema.sql` (si el Postgres no tiene la extensión `pgvector`, sigue sin ella — hoy ninguna
   función de la app la usa, así que no afecta nada).
2. Aplica las migraciones `db/migraciones/*.sql`.
3. `censo:importar` y `osm:importar` — datos abiertos de Madrid (censo de locales + OpenStreetMap),
   pueden tardar varios minutos, son ~215 MB en streaming.
4. `datos:cargar` — las 50 empresas de la demo, asociadas a la cuenta del `--email` indicado.

Probado de punta a punta contra una base de pruebas local (sin privilegios de superusuario, igual que
el rol `captia_user` en producción): 173.044 filas de censo, 13.787 elementos de OSM, 50 empresas — todo
correcto. Es seguro repetirlo si algo falla a mitad de camino.

Las fuentes web que carga `datos:cargar` quedan sin leer todavía — el servicio **Worker** las lee en su
primer ciclo. Las alertas de "cambio detectado" que se ven en la demo local **no se copian**: en EasyPanel
se generarán solas con el tiempo, a medida que el worker detecte cambios reales. Las primeras horas tras
desplegar, es normal ver pocas o ninguna alerta todavía.

## 5. Comprobar que quedó bien
```bash
deploy/comprobar.sh https://<dominio-de-la-app> <clave-de-api-creada-en-la-app>
```
Revisa HTTPS, `/api/health`, el OpenAPI, que el MCP exige token, `initialize`, `tools/list` y la API REST.

## Si en algún momento se prefiere no esperar a que el worker genere alertas desde cero
Hay un script aparte, `migrar-a-produccion.mjs` (en `captia-datos/`, junto a los backups), que exporta
tabla por tabla desde el Postgres local y genera los `INSERT` listos para pegar contra cualquier Postgres
— sin necesitar superusuario, a diferencia del restore de los backups diarios. Solo se ha probado contra
una base de pruebas local, nunca contra EasyPanel: revisar su cabecera para el uso exacto antes de
correrlo contra la base real.
