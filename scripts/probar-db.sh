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

# Orden fijo: rls crea los usuarios y las ayudas; contabilidad y tesorería dejan
# los atajos que usan las que siguen. Las demás corren después, por nombre.
PRIMERAS=(rls.test.sql contabilidad.test.sql tesoreria.test.sql)
PRUEBAS=()
for n in "${PRIMERAS[@]}"; do
  PRUEBAS+=("$RAIZ/supabase/tests/$n")
done
for f in "$RAIZ"/supabase/tests/*.test.sql; do
  case " ${PRIMERAS[*]} negocio.test.sql " in
    *" $(basename "$f") "*) ;;
    *) PRUEBAS+=("$f") ;;
  esac
done
for f in "${PRUEBAS[@]}"; do
  echo "→ Pruebas: $(basename "$f")"
  "${PSQL[@]}" -f "$f" 2>&1 | sed -e 's/^psql:[^:]*:[0-9]*: //'
done

# La heladería ya tiene movimientos: quitar.sql debe negarse y no tocar nada.
negarse() {
  local salida
  if salida="$("${PSQL[@]}" -1 -f "$RAIZ/supabase/semillas/heladeria/quitar.sql" 2>&1)"; then
    echo "FALLO: quitar.sql corrió en una base con movimientos ($1)"
    exit 1
  fi
  if ! grep -q "ya tiene movimientos" <<<"$salida"; then
    echo "FALLO: quitar.sql falló por otra razón ($1): $salida"
    exit 1
  fi
  echo "NOTICE:  ok  db:gen-02 quitar.sql se niega en una base con movimientos ($1)"
}
negarse "Monet"

# Segunda pasada (fase 10b, CA 10.3): otra base vacía, las mismas migraciones y
# la semilla de la panadería de ejemplo.
echo "→ Otra base: migraciones + semilla de la panadería de ejemplo"
"${PSQL[@]}" -c "create database negocio"
PSQL=(psql -h "$DATOS" -p "$PUERTO" -U postgres -d negocio -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -f "$RAIZ/supabase/tests/stub_supabase.sql"
for f in "$RAIZ"/supabase/migrations/*.sql; do
  "${PSQL[@]}" -1 -f "$f"
done
"$RAIZ/scripts/sembrar-negocio.sh" "$RAIZ/supabase/semillas/panaderia-ejemplo" "host=$DATOS port=$PUERTO user=postgres dbname=negocio" >/dev/null
echo "→ Pruebas: negocio.test.sql"
"${PSQL[@]}" -f "$RAIZ/supabase/tests/negocio.test.sql" 2>&1 | sed -e 's/^psql:[^:]*:[0-9]*: //'
negarse "panadería"
