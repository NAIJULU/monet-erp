#!/usr/bin/env bash
# Deja una base recién migrada lista para otro negocio (docs/NUEVO-NEGOCIO.md):
# quita lo de la heladería y pone la semilla del negocio, en una sola transacción.
# Uso: scripts/sembrar-negocio.sh supabase/semillas/<negocio> "<url de la base>"
# Cualquier argumento extra se le pasa a psql.
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "Uso: $0 <carpeta de la semilla> <url de la base> [opciones de psql]" >&2
  exit 2
fi
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
CARPETA="$1"
URL="$2"
shift 2
if [ ! -f "$CARPETA/semilla.sql" ]; then
  echo "No encuentro $CARPETA/semilla.sql" >&2
  exit 2
fi

psql "$URL" "$@" -v ON_ERROR_STOP=1 -q -1 \
  -f "$RAIZ/supabase/semillas/heladeria/quitar.sql" \
  -f "$CARPETA/semilla.sql"
echo "Listo: la base quedó con la semilla de $(basename "$CARPETA")."
