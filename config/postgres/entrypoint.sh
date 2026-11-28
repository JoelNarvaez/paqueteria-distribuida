#!/bin/bash
# Entrypoint de PostgreSQL para PC2 y PC3.
#
# PG_ROL=primario -> arranque normal de la imagen (crea la base y corre initdb/ la primera vez).
# PG_ROL=standby  -> si el directorio de datos está vacío, lo clona del primario con
#                    pg_basebackup -R (deja standby.signal y primary_conninfo listos).
#
# Si el directorio ya tiene datos, solo arranca: el rol real lo decide standby.signal.
set -euo pipefail

: "${PG_ROL:=primario}"
: "${PGDATA:=/var/lib/postgresql/data}"

if [ "$PG_ROL" = "standby" ] && [ ! -s "$PGDATA/PG_VERSION" ]; then
  : "${PG_PRIMARIO_HOST:?Falta PG_PRIMARIO_HOST}"
  : "${PG_SLOT:?Falta PG_SLOT}"
  export PGPASSWORD="$POSTGRES_REPL_PASSWORD"

  echo "[standby] Esperando al primario ${PG_PRIMARIO_HOST}..."
  until pg_isready -h "$PG_PRIMARIO_HOST" -p 5432 -q; do sleep 2; done

  # El slot evita que el primario borre WAL que el standby todavía no recibe.
  # -C lo crea; si ya existe (reintegración), se reutiliza.
  existe=$(psql -h "$PG_PRIMARIO_HOST" -U "$POSTGRES_REPL_USER" -d postgres -tAc \
    "SELECT 1 FROM pg_replication_slots WHERE slot_name = '${PG_SLOT}'")
  opciones_slot=(-S "$PG_SLOT")
  [ "$existe" = "1" ] || opciones_slot+=(-C)

  echo "[standby] Clonando datos del primario con pg_basebackup..."
  mkdir -p "$PGDATA"
  chown postgres:postgres "$PGDATA"
  chmod 700 "$PGDATA"
  # --checkpoint=fast: pide el checkpoint ya, en vez de esperar el siguiente (hasta 5 min).
  gosu postgres pg_basebackup -h "$PG_PRIMARIO_HOST" -U "$POSTGRES_REPL_USER" \
    -D "$PGDATA" -X stream -R -P --checkpoint=fast "${opciones_slot[@]}"
  echo "[standby] Listo, arrancando como standby."
fi

exec docker-entrypoint.sh "$@"
