#!/bin/bash
# Arma el cluster shardeado de MongoDB. Se corre UNA vez, en PC1, con los
# contenedores mongo-config, mongo-shard y mongos levantados en las 3 PCs:
#
#   bash scripts/mongo/iniciar-cluster.sh
#
# Qué hace, en orden:
#   1. Espera a que respondan los 3 config servers y los 3 nodos del shard.
#   2. Inicia el replica set de CONFIGURACIÓN (cfg_paqueteria, puerto 27019).
#   3. Crea los usuarios del cluster (admin, exporter, app) con la "excepción de
#      localhost": con autenticación activada pero sin ningún usuario, MongoDB
#      permite crear el primero desde la misma máquina.
#   4. Inicia el replica set del SHARD (shard_paqueteria, puerto 27018) y crea
#      sus usuarios locales (el exporter lo consulta directo, sin pasar por mongos).
#   5. Espera a mongos, registra el shard (sh.addShard) y ejecuta
#      bd/mongo/01-colecciones.js (colecciones, índices y sharding).
#
# Es idempotente: si algo ya estaba hecho, lo informa y sigue.
#
# Nota: las contraseñas viajan dentro de la URI de conexión, así que en el .env
# conviene usar contraseñas sin caracteres que haya que escapar en una URL
# (sin @ : / ? # %).
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$RAIZ/.env}"
set -a; source "$ENV_FILE"; set +a

# Contenedores desde los que se ejecuta mongosh. Importan para la excepción de
# localhost: el primer usuario de un replica set solo se puede crear desde una
# conexión local a ese mongod, así que cada paso usa el contenedor que le toca.
CONTENEDOR_CONFIG="${CONTENEDOR_CONFIG:-mongo-config}"
CONTENEDOR_SHARD="${CONTENEDOR_SHARD:-mongo-shard}"
export RS_CONFIG="${RS_CONFIG:-cfg_paqueteria}"
export RS_SHARD="${RS_SHARD:-shard_paqueteria}"
export CONFIG_HOSTS="${MONGO_CONFIG_HOSTS:-$PC1_IP:27019,$PC2_IP:27019,$PC3_IP:27019}"
export SHARD_HOSTS="${MONGO_SHARD_HOSTS:-$PC1_IP:27018,$PC2_IP:27018,$PC3_IP:27018}"
export MONGOS="${MONGO_MONGOS:-$PC1_IP:27017}"
export MONGO_DATABASE="${MONGO_DATABASE:-paqueteria}"
export MONGO_APP_USER="${MONGO_APP_USER:-app_paqueteria}"
export MONGO_APP_PASSWORD="${MONGO_APP_PASSWORD:-$MONGO_ROOT_PASSWORD}"
export MONGO_EXPORTER_USER="${MONGO_EXPORTER_USER:-exporter}"
export MONGO_EXPORTER_PASSWORD="${MONGO_EXPORTER_PASSWORD:-$MONGO_ROOT_PASSWORD}"

# Variables que se les pasan a los contenedores (las lee el script de mongosh).
VARS=(-e MONGO_ROOT_USER -e MONGO_ROOT_PASSWORD -e MONGO_DATABASE
      -e MONGO_APP_USER -e MONGO_APP_PASSWORD
      -e MONGO_EXPORTER_USER -e MONGO_EXPORTER_PASSWORD
      -e RS_CONFIG -e RS_SHARD -e CONFIG_HOSTS -e SHARD_HOSTS
      -e USUARIO -e CLAVE -e ROLES -e DESTINO -e OPCIONES)

titulo() { printf '\n==== %s ====\n' "$1"; }

# mongosh SIN autenticar: ping, rs.initiate y la excepción de localhost.
#   $1 = contenedor · $2 = host:puerto · resto = argumentos de mongosh
mongo_libre() {
  local contenedor="$1"; export DESTINO="$2"; shift 2
  docker exec -i "${VARS[@]}" "$contenedor" \
    sh -c 'exec mongosh --quiet "mongodb://$DESTINO/?directConnection=true" "$@"' sh "$@"
}

# mongosh autenticado como administrador.
#   $1 = contenedor · $2 = host:puerto · resto = argumentos de mongosh
#   OPCIONES agrega parámetros a la URI (directConnection para un nodo suelto, vacío para mongos)
mongo_admin() {
  local contenedor="$1"; export DESTINO="$2"; shift 2
  docker exec -i "${VARS[@]}" "$contenedor" \
    sh -c 'exec mongosh --quiet "mongodb://$MONGO_ROOT_USER:$MONGO_ROOT_PASSWORD@$DESTINO/?authSource=admin&$OPCIONES" "$@"' sh "$@"
}

esperar_mongod() {
  printf '  %s ... ' "$1"
  for _ in $(seq 1 60); do
    if mongo_libre "$CONTENEDOR_CONFIG" "$1" --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; then
      echo 'responde'; return 0
    fi
    sleep 2
  done
  echo 'NO responde'; return 1
}

# Inicia un replica set y espera a que tenga primario.
#   $1 = puerto local · $2 = nombre del replica set · $3 = nombre de la variable con los hosts
#   $4 = "configsvr" para el replica set de configuración
iniciar_rs() {
  local contenedor="$1" puerto="$2"
  export TIPO="${5:-}" NOMBRE_RS="$3" HOSTS_RS="${!4}" DESTINO="127.0.0.1:$puerto"
  docker exec -i "${VARS[@]}" -e TIPO -e NOMBRE_RS -e HOSTS_RS "$contenedor" \
    sh -c 'exec mongosh --quiet "mongodb://$DESTINO/?directConnection=true" --eval "
      const config = {
        _id: process.env.NOMBRE_RS,
        members: process.env.HOSTS_RS.split(\",\").map((h, i) => ({ _id: i, host: h.trim() })),
      };
      if (process.env.TIPO === \"configsvr\") config.configsvr = true;
      try {
        printjson(rs.initiate(config));
      } catch (e) {
        // Ya iniciado: Mongo responde AlreadyInitialized, o pide autenticación
        // porque el replica set existe y ya tiene usuarios.
        if (!/already|AlreadyInitialized|not authorized|Unauthorized|requires authentication/i.test(e.message)) throw e;
        print(\"El replica set ya estaba iniciado, se omite.\");
      }
    "' sh

  printf '  esperando primario de %s ... ' "$NOMBRE_RS"
  for _ in $(seq 1 60); do
    if [ "$(mongo_libre "$contenedor" "127.0.0.1:$puerto" --eval 'db.hello().isWritablePrimary' 2>/dev/null | tail -1)" = 'true' ]; then
      echo 'listo'; return 0
    fi
    sleep 2
  done
  echo 'sin primario'; return 1
}

# Crea el PRIMER usuario (excepción de localhost). Si ya existe, Mongo pide
# autenticación y el error se reporta sin detener el script.
crear_administrador() {
  mongo_libre "$1" "$2" --eval '
    try {
      db.getSiblingDB("admin").createUser({
        user: process.env.MONGO_ROOT_USER,
        pwd: process.env.MONGO_ROOT_PASSWORD,
        roles: ["root"],
      });
      print("+ administrador creado");
    } catch (e) {
      print("= administrador: " + (e.codeName || "") + " " + e.message.split("\n")[0]);
    }
  ' || true
}

# Crea o actualiza un usuario, ya autenticado.  $1 = destino · $2 = usuario · $3 = clave · $4 = roles (JSON)
crear_usuario() {
  export USUARIO="$3" CLAVE="$4" ROLES="$5"
  mongo_admin "$1" "$2" --eval '
    const admin = db.getSiblingDB("admin");
    const usuario = process.env.USUARIO, roles = JSON.parse(process.env.ROLES);
    if (admin.getUser(usuario)) {
      admin.updateUser(usuario, { roles });
      print("= " + usuario + ": ya existía, roles actualizados");
    } else {
      admin.createUser({ user: usuario, pwd: process.env.CLAVE, roles });
      print("+ " + usuario + ": creado");
    }
  '
}

export OPCIONES='directConnection=true'

# -----------------------------------------------------------------------------
titulo "1. Esperando a los nodos de MongoDB"
for destino in ${CONFIG_HOSTS//,/ } ${SHARD_HOSTS//,/ }; do esperar_mongod "$destino"; done

titulo "2. Replica set de configuración ($RS_CONFIG)"
iniciar_rs "$CONTENEDOR_CONFIG" 27019 "$RS_CONFIG" CONFIG_HOSTS configsvr

titulo "3. Usuarios del cluster (viven en los config servers)"
crear_administrador "$CONTENEDOR_CONFIG" 127.0.0.1:27019
# exporter: solo lectura de estado y métricas (lo usa mongodb_exporter).
crear_usuario "$CONTENEDOR_CONFIG" 127.0.0.1:27019 "$MONGO_EXPORTER_USER" "$MONGO_EXPORTER_PASSWORD" \
  '[{"role":"clusterMonitor","db":"admin"},{"role":"read","db":"local"}]'
# app: la API solo necesita leer y escribir los datos de la paquetería.
crear_usuario "$CONTENEDOR_CONFIG" 127.0.0.1:27019 "$MONGO_APP_USER" "$MONGO_APP_PASSWORD" \
  "[{\"role\":\"readWrite\",\"db\":\"$MONGO_DATABASE\"}]"

titulo "4. Replica set del shard ($RS_SHARD)"
iniciar_rs "$CONTENEDOR_SHARD" 27018 "$RS_SHARD" SHARD_HOSTS
crear_administrador "$CONTENEDOR_SHARD" 127.0.0.1:27018
crear_usuario "$CONTENEDOR_SHARD" 127.0.0.1:27018 "$MONGO_EXPORTER_USER" "$MONGO_EXPORTER_PASSWORD" \
  '[{"role":"clusterMonitor","db":"admin"},{"role":"read","db":"local"}]'

titulo "5. mongos: registrar el shard y crear las colecciones"
# mongos se reinicia en bucle mientras no exista el replica set de configuración;
# desde el paso 2 ya debe poder arrancar solo.
export OPCIONES=''
printf '  esperando a mongos en %s ... ' "$MONGOS"
for _ in $(seq 1 90); do
  if mongo_admin "$CONTENEDOR_CONFIG" "$MONGOS" --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; then
    echo 'responde'; break
  fi
  sleep 2
done

mongo_admin "$CONTENEDOR_CONFIG" "$MONGOS" --eval '
  const nombre = process.env.RS_SHARD;
  if (db.getSiblingDB("config").shards.find().toArray().some(s => s._id === nombre)) {
    print("= el shard " + nombre + " ya estaba registrado");
  } else {
    printjson(sh.addShard(nombre + "/" + process.env.SHARD_HOSTS));
  }
'

# El script de colecciones está montado en /bd dentro del contenedor (ver el compose).
mongo_admin "$CONTENEDOR_CONFIG" "$MONGOS" /bd/01-colecciones.js

titulo "Estado final del cluster"
mongo_admin "$CONTENEDOR_CONFIG" "$MONGOS" --eval 'sh.status()'

cat <<FIN

Listo. Siguiente paso: cargar los documentos de prueba
  cd bd/generador && npm install && npm run generar:mongo
FIN
