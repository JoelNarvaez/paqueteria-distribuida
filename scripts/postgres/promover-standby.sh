#!/bin/bash
# FAILOVER de PostgreSQL: convierte el standby en primario.
# Se corre en la PC del standby (PC3) cuando el primario (PC2) cayó:
#
#   bash scripts/postgres/promover-standby.sh
#
# La API detecta sola el nuevo primario en su siguiente consulta.
# IMPORTANTE: antes de volver a encender PC2, reintegrarla como standby
# (scripts/postgres/reintegrar-como-standby.sh) para no tener dos primarios.
set -euo pipefail

CONTENEDOR="${CONTENEDOR:-postgres}"

if [ "$(docker exec "$CONTENEDOR" psql -U postgres -tAc 'SELECT pg_is_in_recovery()')" != "t" ]; then
  echo "Este nodo ya es primario, no hay nada que promover."
  exit 0
fi

echo "Promoviendo el standby a primario..."
docker exec "$CONTENEDOR" psql -U postgres -tAc 'SELECT pg_promote(true, 60)'
docker exec "$CONTENEDOR" psql -U postgres -tAc \
  "SELECT 'Ahora es primario. Archivo WAL actual (los 8 primeros dígitos son el timeline): ' || pg_walfile_name(pg_current_wal_lsn())"
