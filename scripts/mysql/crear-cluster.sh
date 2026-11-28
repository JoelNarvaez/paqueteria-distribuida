#!/bin/bash
# Arma el InnoDB Cluster (Group Replication de 3 nodos). Se corre UNA vez, en PC1,
# con el contenedor mysql ya levantado en las 3 PCs:
#
#   bash scripts/mysql/crear-cluster.sh
#
# 1. Carga el esquema y crea el usuario de la app en PC1.
# 2. Configura los 3 nodos, crea el cluster en PC1 y agrega PC2 y PC3 (por clonación).
# Después se levanta MySQL Router en PC1 y PC2 (docker compose up -d).
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$RAIZ/.env}"
CONTENEDOR="${CONTENEDOR:-mysql}"

set -a; source "$ENV_FILE"; set +a

mysql_root() {
  docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" "$CONTENEDOR" mysql -uroot "$@"
}

echo "== Esperando a que MySQL responda en el contenedor $CONTENEDOR =="
until mysql_root -e 'SELECT 1' >/dev/null 2>&1; do sleep 2; done

echo "== Esquema y usuario de la app en PC1 =="
if mysql_root -N -e "SELECT 1 FROM information_schema.tables WHERE table_schema='$MYSQL_DATABASE' AND table_name='facturas'" | grep -q 1; then
  echo "El esquema ya existe, se omite."
else
  mysql_root "$MYSQL_DATABASE" < "$RAIZ/bd/mysql/01-esquema.sql"
fi
mysql_root <<SQL
CREATE USER IF NOT EXISTS '$MYSQL_APP_USER'@'%' IDENTIFIED BY '$MYSQL_APP_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`$MYSQL_DATABASE\`.* TO '$MYSQL_APP_USER'@'%';
SQL

echo "== Creando el cluster =="
# mysqlsh necesita una sesión inicial explícita; si no, intenta entrar como root sin contraseña.
docker exec -i \
  -e PC1_IP -e PC2_IP -e PC3_IP -e MYSQL_ROOT_PASSWORD -e MYSQL_REPL_USER -e MYSQL_REPL_PASSWORD \
  "$CONTENEDOR" sh -c 'mysqlsh --js --no-wizard --host=127.0.0.1 --user=root --password="$MYSQL_ROOT_PASSWORD"' \
  < "$RAIZ/scripts/mysql/crear-cluster.js"
