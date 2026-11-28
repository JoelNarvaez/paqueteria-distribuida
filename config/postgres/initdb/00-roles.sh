#!/bin/bash
# Se ejecuta una sola vez, al crear el primario (docker-entrypoint-initdb.d), antes del esquema.
# - replicador: usuario con permiso REPLICATION que usa el standby para copiar el WAL
# - usuario de la app: el que usa la API, solo con permisos sobre datos
# Sin "set -e": la imagen hace "source" de este archivo y ya corre con -e;
# psql se detiene en el primer error por ON_ERROR_STOP.

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
  CREATE ROLE ${POSTGRES_REPL_USER} WITH REPLICATION LOGIN PASSWORD '${POSTGRES_REPL_PASSWORD}';
  CREATE ROLE ${POSTGRES_APP_USER} WITH LOGIN PASSWORD '${POSTGRES_APP_PASSWORD}';

  -- Todo lo que cree postgres en public (el esquema que corre después) queda accesible para la app.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${POSTGRES_APP_USER};
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${POSTGRES_APP_USER};
SQL

# La regla "host all all all" que trae la imagen no cubre conexiones de replicación.
echo "host replication ${POSTGRES_REPL_USER} all scram-sha-256" >> "$PGDATA/pg_hba.conf"
