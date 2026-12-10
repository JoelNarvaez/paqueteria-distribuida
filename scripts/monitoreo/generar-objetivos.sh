#!/bin/bash
# Genera las listas de objetivos de Prometheus (config/monitoreo/objetivos/*.json)
# con las IPs del .env, para no repetirlas dentro de prometheus.yml.
#
#   bash scripts/monitoreo/generar-objetivos.sh
#
# Se corre en PC3 (donde vive Prometheus) cada vez que cambie una IP o se mueva
# un servicio de PC. Prometheus relee estos archivos solo, sin reiniciarse.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$RAIZ/.env}"
DESTINO="$RAIZ/config/monitoreo/objetivos"
set -a; source "$ENV_FILE"; set +a

mkdir -p "$DESTINO"

# Un archivo por trabajo. Las etiquetas (equipo, rol) son las que usan los
# tableros y las alertas para decir en qué PC pasó cada cosa.
cat > "$DESTINO/node.json" <<JSON
[
  { "targets": ["$PC1_IP:9100"], "labels": { "equipo": "pc1" } },
  { "targets": ["$PC2_IP:9100"], "labels": { "equipo": "pc2" } },
  { "targets": ["$PC3_IP:9100"], "labels": { "equipo": "pc3" } }
]
JSON

cat > "$DESTINO/mysql.json" <<JSON
[
  { "targets": ["$PC1_IP:9104"], "labels": { "equipo": "pc1", "rol": "miembro" } },
  { "targets": ["$PC2_IP:9104"], "labels": { "equipo": "pc2", "rol": "miembro" } },
  { "targets": ["$PC3_IP:9104"], "labels": { "equipo": "pc3", "rol": "miembro" } }
]
JSON

# Sin etiqueta "rol": primario y standby se intercambian en el failover. El papel
# real lo da pg_replication_is_replica y así lo muestra el tablero 02.
cat > "$DESTINO/postgres.json" <<JSON
[
  { "targets": ["$PC2_IP:9187"], "labels": { "equipo": "pc2" } },
  { "targets": ["$PC3_IP:9187"], "labels": { "equipo": "pc3" } }
]
JSON

cat > "$DESTINO/mongodb.json" <<JSON
[
  { "targets": ["$PC1_IP:9216"], "labels": { "equipo": "pc1", "rol": "shard" } },
  { "targets": ["$PC2_IP:9216"], "labels": { "equipo": "pc2", "rol": "shard" } },
  { "targets": ["$PC3_IP:9216"], "labels": { "equipo": "pc3", "rol": "shard" } },
  { "targets": ["$PC1_IP:9217"], "labels": { "equipo": "pc1", "rol": "config" } },
  { "targets": ["$PC2_IP:9217"], "labels": { "equipo": "pc2", "rol": "config" } },
  { "targets": ["$PC3_IP:9217"], "labels": { "equipo": "pc3", "rol": "config" } },
  { "targets": ["$PC1_IP:9218"], "labels": { "equipo": "pc1", "rol": "mongos" } },
  { "targets": ["$PC2_IP:9218"], "labels": { "equipo": "pc2", "rol": "mongos" } }
]
JSON

cat > "$DESTINO/api.json" <<JSON
[
  { "targets": ["$PC1_IP:${API_PUERTO:-8080}"], "labels": { "equipo": "pc1", "rol": "principal" } },
  { "targets": ["$PC2_IP:${API_PUERTO:-8080}"], "labels": { "equipo": "pc2", "rol": "respaldo" } }
]
JSON

echo "Objetivos escritos en $DESTINO:"
ls -1 "$DESTINO"
echo
echo "Comprobar en Prometheus: http://$PC3_IP:9090/targets"
