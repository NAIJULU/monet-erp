#!/usr/bin/env bash
# Prueba las migraciones y la RLS en un Postgres 16 local y desechable.
# Uso: npm run test:db
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PUERTO="${PUERTO:-54329}"
DATOS="$(mktemp -d)"
LOG="$DATOS/postgres.log"

ejecutar_pg() {
  if [ "$(id -u)" = "0" ]; then
    chown -R postgres "$DATOS"
    su postgres -s /bin/bash -c "$*"
  else
    bash -c "$*"
  fi
}

limpiar() {
  ejecutar_pg "'$PGBIN/pg_ctl' -D '$DATOS/pg' -m immediate stop" >/dev/null 2>&1 || true
  rm -rf "$DATOS"
}
trap limpiar EXIT

ejecutar_pg "'$PGBIN/initdb' -D '$DATOS/pg' -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null"
ejecutar_pg "'$PGBIN/pg_ctl' -D '$DATOS/pg' -o '-p $PUERTO -k $DATOS' -l '$LOG' -w start >/dev/null"

PSQL=(psql -h "$DATOS" -p "$PUERTO" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

echo "→ Simulando Supabase (roles, auth, storage)"
"${PSQL[@]}" -f "$RAIZ/supabase/tests/stub_supabase.sql"

for f in "$RAIZ"/supabase/migrations/*.sql; do
  echo "→ Migración $(basename "$f")"
  "${PSQL[@]}" -1 -f "$f"
done

# rls.test.sql va primero: crea los usuarios y las ayudas que usan las demás.
PRUEBAS=("$RAIZ/supabase/tests/rls.test.sql")
for f in "$RAIZ"/supabase/tests/*.test.sql; do
  [ "$(basename "$f")" = "rls.test.sql" ] || PRUEBAS+=("$f")
done
for f in "${PRUEBAS[@]}"; do
  echo "→ Pruebas: $(basename "$f")"
  "${PSQL[@]}" -f "$f" 2>&1 | sed -e 's/^psql:[^:]*:[0-9]*: //'
done
