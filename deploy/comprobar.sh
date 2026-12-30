#!/usr/bin/env bash
# Comprueba un despliegue de Captia desde fuera: HTTPS, salud, OpenAPI y servidor MCP.
#   deploy/comprobar.sh https://captia.tudominio.com cap_xxxxx
# El token (de «Claves de API») se pasa como argumento o en CAPTIA_TOKEN; no se imprime.
set -u
URL="${1:-}"; TOKEN="${2:-${CAPTIA_TOKEN:-}}"
[ -z "$URL" ] && { echo "Uso: $0 https://tu-dominio [cap_token]"; exit 2; }
URL="${URL%/}"; fallos=0
ok() { echo "✓ $1"; }; ko() { echo "✗ $1"; fallos=$((fallos+1)); }
case "$URL" in https://*) ok "usa HTTPS";; http://localhost*|http://127.0.0.1*) echo "• local (sin HTTPS): vale para pruebas, no para Claude en la nube";; *) ko "no es HTTPS: Claude en la nube no podrá conectar";; esac
[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/api/health")" = "200" ] && ok "/api/health responde (app y base de datos)" || ko "/api/health no responde 200"
curl -s "$URL/api/v1/openapi.json" | grep -q '"openapi"' && ok "OpenAPI publicado" || ko "no hay OpenAPI en /api/v1/openapi.json"
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$URL/api/mcp" -H 'Content-Type: application/json' -d '{}')" = "401" ] && ok "el MCP exige token (401 sin él)" || ko "el MCP no devolvió 401 sin token"
if [ -n "$TOKEN" ]; then
  H=(-H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json")
  curl -s -X POST "$URL/api/mcp" "${H[@]}" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | grep -q '"serverInfo"' && ok "MCP initialize con token" || ko "MCP initialize falló (¿token válido?)"
  n=$(curl -s -X POST "$URL/api/mcp" "${H[@]}" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | grep -o '"name"' | wc -l | tr -d ' ')
  [ "$n" -ge 5 ] && ok "MCP lista $n herramientas" || ko "MCP tools/list devolvió $n herramientas"
  curl -s "$URL/api/v1/empresas?q=zara&max=5" -H "Authorization: Bearer $TOKEN" | grep -q '"success":true' && ok "API REST /empresas responde" || ko "API REST /empresas falló (¿cargaste el censo con npm run censo:importar?)"
else
  echo "• sin token: omito las pruebas autenticadas"
fi
[ $fallos -eq 0 ] && echo "Todo bien" || { echo "$fallos comprobación(es) fallaron"; exit 1; }
