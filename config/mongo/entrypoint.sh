#!/bin/bash
# Entrypoint de los MongoDB del cluster (config servers, shard y mongos).
#
# Único trabajo: copiar el keyfile a un lugar con los permisos que mongod exige
# (dueño mongodb y 400) antes de arrancar.
#
# Por qué: mongod se niega a arrancar si el keyfile es legible por otros
#   ("permissions on /config/keyfile are too open").
# Un archivo montado desde Windows o desde una carpeta compartida de VirtualBox
# aparece con permisos 777, igual que el .cnf que MySQL ignoraba (ver bitacora.md).
# Copiarlo dentro del contenedor evita depender de los permisos del host.
set -euo pipefail

ORIGEN="${MONGO_KEYFILE_ORIGEN:-/config/keyfile}"
DESTINO=/run/mongo/keyfile

if [ ! -s "$ORIGEN" ]; then
  echo "[mongo] Falta el keyfile en $ORIGEN. Genéralo con scripts/mongo/generar-keyfile.sh" >&2
  exit 1
fi

mkdir -p /run/mongo
install -m 400 -o mongodb -g mongodb "$ORIGEN" "$DESTINO"

exec docker-entrypoint.sh "$@"
