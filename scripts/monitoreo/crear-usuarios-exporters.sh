#!/bin/bash
# Crea los usuarios de SOLO LECTURA que usan los exporters de Prometheus.
#
#   bash scripts/monitoreo/crear-usuarios-exporters.sh
#
# Se corre en PC1 y en PC2 (en cada una hace la parte que le toca):
#   - MySQL:      se crea una vez por el MySQL Router (siempre pega en el primario)
#                 y Group Replication lo copia a los otros dos nodos.
#   - PostgreSQL: se crea en el primario (PC2) y el standby lo recibe por el WAL.
#   - MongoDB:    ya lo crea scripts/mongo/iniciar-cluster.sh; aquí solo se verifica.
#
# Los tres usuarios NO pueden modificar datos: solo leer estado y métricas.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$RAIZ/.env}"
set -a; source "$ENV_FILE"; set +a

MYSQL_EXPORTER_USER="${MYSQL_EXPORTER_USER:-exporter}"
POSTGRES_EXPORTER_USER="${POSTGRES_EXPORTER_USER:-exporter}"
MONGO_EXPORTER_USER="${MONGO_EXPORTER_USER:-exporter}"
PUERTO_ESCRITURA="${MYSQL_PUERTO:-6446}"   # MySQL Router: escribe siempre en el primario

existe_contenedor() { docker inspect "$1" >/dev/null 2>&1; }
titulo() { printf '\n==== %s ====\n' "$1"; }

# --- MySQL -------------------------------------------------------------------
titulo "MySQL"
if existe_contenedor mysql; then
  # PROCESS: ver procesos y variables · REPLICATION CLIENT: estado de la replicación
  # SELECT en performance_schema: tablas de Group Replication
  docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql \
    mysql -uroot -h 127.0.0.1 -P "$PUERTO_ESCRITURA" <<SQL
CREATE USER IF NOT EXISTS '$MYSQL_EXPORTER_USER'@'%' IDENTIFIED BY '$MYSQL_EXPORTER_PASSWORD'
  WITH MAX_USER_CONNECTIONS 3;
ALTER USER '$MYSQL_EXPORTER_USER'@'%' IDENTIFIED BY '$MYSQL_EXPORTER_PASSWORD';
GRANT PROCESS, REPLICATION CLIENT, SELECT ON *.* TO '$MYSQL_EXPORTER_USER'@'%';
SQL
  echo "Usuario $MYSQL_EXPORTER_USER listo (se replica a los 3 nodos)."
  docker exec -i -e MYSQL_PWD="$MYSQL_EXPORTER_PASSWORD" mysql \
    mysql -u"$MYSQL_EXPORTER_USER" -h 127.0.0.1 -P 3306 -e "SELECT 'conexión del exporter OK' AS prueba" || \
    echo "AVISO: el usuario no pudo conectarse todavía (¿el nodo local aún no recibió la replicación?)."
else
  echo "No hay contenedor mysql en esta PC, se omite."
fi

# --- PostgreSQL --------------------------------------------------------------
titulo "PostgreSQL"
if existe_contenedor postgres; then
  if [ "$(docker exec postgres psql -U postgres -tAc 'SELECT pg_is_in_recovery()')" = "t" ]; then
    echo "Este nodo es el standby: el usuario se crea en el primario y llega por replicación. Se omite."
  else
    # pg_monitor es el rol que trae PostgreSQL justo para herramientas de monitoreo.
    docker exec -i postgres psql -v ON_ERROR_STOP=1 -U postgres <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$POSTGRES_EXPORTER_USER') THEN
    CREATE ROLE $POSTGRES_EXPORTER_USER WITH LOGIN PASSWORD '$POSTGRES_EXPORTER_PASSWORD';
  ELSE
    ALTER ROLE $POSTGRES_EXPORTER_USER WITH LOGIN PASSWORD '$POSTGRES_EXPORTER_PASSWORD';
  END IF;
END
\$\$;
GRANT pg_monitor TO $POSTGRES_EXPORTER_USER;
SQL
    echo "Rol $POSTGRES_EXPORTER_USER listo (el standby lo recibe por el WAL)."
  fi
else
  echo "No hay contenedor postgres en esta PC, se omite."
fi

# --- MongoDB -----------------------------------------------------------------
titulo "MongoDB"
if existe_contenedor mongo-shard; then
  if docker exec -i -e U="$MONGO_EXPORTER_USER" -e P="$MONGO_EXPORTER_PASSWORD" mongo-shard \
      sh -c 'mongosh --quiet "mongodb://$U:$P@127.0.0.1:27018/?authSource=admin&directConnection=true" --eval "db.adminCommand({ping:1}).ok"' >/dev/null 2>&1; then
    echo "El usuario $MONGO_EXPORTER_USER ya puede leer el shard."
  else
    echo "El usuario $MONGO_EXPORTER_USER todavía no funciona: corre scripts/mongo/iniciar-cluster.sh."
  fi
else
  echo "No hay contenedor mongo-shard en esta PC, se omite."
fi

titulo "Siguiente paso"
cat <<FIN
1. Levantar los exporters:  docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d
2. En PC3:                  bash scripts/monitoreo/generar-objetivos.sh
3. Revisar que todos los objetivos estén UP en http://$PC3_IP:9090/targets
FIN
