#!/bin/bash
# Reintegra un primario viejo como STANDBY del primario actual, después de un failover.
# Borra sus datos y los vuelve a clonar del primario con pg_basebackup.
#
# Ejemplo: PC2 cayó, se promovió PC3. Al recuperar PC2, en PC2:
#   bash scripts/postgres/reintegrar-como-standby.sh pc2 <IP_DE_PC3>
#
# Para regresar a la configuración original (PC2 primario, PC3 standby) se repite
# el proceso al revés: promover PC2 y reintegrar PC3 apuntando a PC2.
set -euo pipefail

PC="${1:?Uso: reintegrar-como-standby.sh <pc2|pc3> <ip_del_primario_actual>}"
PRIMARIO="${2:?Falta la IP del primario actual}"
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE=(docker compose --env-file "$RAIZ/.env" -f "$RAIZ/despliegue/$PC/docker-compose.yml")

read -r -p "Se BORRARÁN los datos de PostgreSQL de $PC y se clonarán de $PRIMARIO. ¿Continuar? [s/N] " r
[ "$r" = "s" ] || exit 1

"${COMPOSE[@]}" rm -sf postgres
docker volume rm -f paqueteria_postgres

# PG_ROL=standby hace que el entrypoint clone los datos del primario antes de arrancar.
PG_ROL=standby PG_PRIMARIO_HOST="$PRIMARIO" PG_SLOT="standby_$PC" "${COMPOSE[@]}" up -d postgres
"${COMPOSE[@]}" logs -f postgres
