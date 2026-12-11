# Instalación — MongoDB (cluster shardeado: config servers + shard + mongos)

Responsable: Mariel. Versión: **MongoDB 8.0** (imagen `mongo:8.0`, incluye `mongosh`).

## Qué se monta

| PC | Servicio | Puerto | Rol |
|---|---|---|---|
| PC1, PC2, PC3 | `mongo-config` | 27019 | Miembro del replica set de configuración (`cfg_paqueteria`) |
| PC1, PC2, PC3 | `mongo-shard` | 27018 | Miembro del replica set del shard (`shard_paqueteria`) |
| PC1, PC2 | `mongos` | 27017 | Router: único punto de entrada para la API y el generador |

Son **tres piezas distintas** y conviene no confundirlas en la defensa:

- **Replica set del shard** — los datos (las 5 colecciones). 3 miembros: si cae uno, los otros dos tienen mayoría y eligen primario solos (igual que Group Replication en MySQL).
- **Replica set de configuración** — el catálogo del cluster: qué chunk vive en qué shard, los usuarios y qué colecciones están shardeadas. No guarda datos de la paquetería. También con 3 miembros, porque si se queda sin mayoría el cluster deja de aceptar escrituras.
- **mongos** — no almacena nada: recibe la consulta, le pregunta al catálogo en qué shard está y la manda allá. La API apunta a los dos mongos y el driver cambia al otro si uno se cae.

Con un solo shard, el sharding no reparte los datos entre máquinas (eso lo hace la replicación), pero sí queda **toda la arquitectura instalada y funcionando**, que es lo que pide el proyecto; agregar un segundo shard después es solo repetir el replica set y un `sh.addShard`.

**Memoria:** cada `mongod` lleva `--wiredTigerCacheSizeGB` (0.5 el shard, 0.25 el de configuración). Sin ese límite, cada uno intenta quedarse con ~50 % de la RAM, y en cada VM hay dos `mongod` más MySQL, PostgreSQL y los exporters.

### Por qué `network_mode: host`

Cada miembro de un replica set se registra con una dirección y esa dirección es la que los demás usan para conectarse. Con la red normal de Docker se registraría una IP interna del contenedor, que las otras PCs no alcanzan. Es el mismo motivo por el que MySQL usa `host` (ver [mysql.md](mysql.md)).

### Seguridad: keyfile y usuarios

- Los miembros se autentican entre sí con un **keyfile** (archivo con 756 bytes al azar). Tiene que ser **idéntico en las 3 PCs**; se comparte por fuera del repositorio, igual que el `.env` (`.gitignore` ya ignora `keyfile*`).
- Activar el keyfile activa también la autenticación de clientes, así que nadie entra sin usuario.
- Tres usuarios, cada uno con lo mínimo que necesita:

| Usuario | Rol | Para qué |
|---|---|---|
| `MONGO_ROOT_USER` | `root` | administración (crear colecciones, sharding, mantenimiento) |
| `MONGO_APP_USER` | `readWrite` solo en `paqueteria` | el que usa la API |
| `MONGO_EXPORTER_USER` | `clusterMonitor` + `read` en `local` | el que usa `mongodb_exporter` (no puede escribir) |

El primer usuario se crea con la **excepción de localhost**: con la autenticación activada pero sin ningún usuario, MongoDB permite crear uno desde la misma máquina. Después ya todo va autenticado.

## Pasos

Requisitos: las 3 VMs con Docker, en la misma red, con IPs fijas, el repo clonado y el mismo `.env` en la raíz.

**1. En PC1**, generar el keyfile y copiarlo a las otras dos PCs (misma ruta):

```bash
bash scripts/mongo/generar-keyfile.sh
scp config/mongo/keyfile usuario@192.168.50.12:~/paqueteria-distribuida/config/mongo/keyfile
scp config/mongo/keyfile usuario@192.168.50.13:~/paqueteria-distribuida/config/mongo/keyfile
```

**2. En las 3 PCs**, levantar los procesos de Mongo (desde la raíz del repo):

```bash
docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d mongo-config mongo-shard
docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d mongos   # solo PC1 y PC2
```

`mongos` se reinicia en bucle mientras no exista el replica set de configuración: es **normal** hasta el paso 3.

**3. En PC1**, armar el cluster (una sola vez):

```bash
bash scripts/mongo/iniciar-cluster.sh
```

El script, en orden:

1. Espera a que respondan los 6 procesos `mongod`.
2. `rs.initiate()` del replica set de configuración y espera a que tenga primario.
3. Crea los tres usuarios (el primero por la excepción de localhost).
4. `rs.initiate()` del replica set del shard y crea sus usuarios locales (el exporter lo consulta directo, sin pasar por mongos).
5. Espera a `mongos`, registra el shard (`sh.addShard`) y ejecuta [`bd/mongo/01-colecciones.js`](../../bd/mongo/01-colecciones.js): crea las 5 colecciones con sus validadores e índices, habilita el sharding de la base y shardea `eventos_rastreo` por `envio_id` hasheado.

Es **idempotente**: si algo ya estaba hecho lo dice y sigue, así que se puede volver a correr sin miedo.

**4. Cargar los documentos de prueba** (después del generador de MySQL/PostgreSQL, porque los eventos se construyen a partir de los envíos que existen):

```bash
cd bd/generador
npm install
npm run generar:mongo                  # ~250,000 documentos
npm run generar:mongo -- --reiniciar   # vacía las colecciones antes
```

## Colecciones

| Colección | Documentos | Índices (además de `_id`) |
|---|---|---|
| `eventos_rastreo` **(shardeada)** | ~129,000 | shard key `{envio_id: hashed}`, `{envio_id, fecha}`, `{tipo, fecha}`, `{ubicacion.estado, fecha}` |
| `entregas` | ~18,300 | `{envio_id}`, `{fecha}` |
| `incidencias` | ~1,900 | `{envio_id}`, `{estado, fecha}`, `{tipo}` |
| `notificaciones` | ~41,100 | `{cliente_id, fecha}`, `{envio_id}`, `{leida, fecha}` |
| `bitacora_api` | ~60,000 | `{fecha}`, `{resultado, fecha}`, `{servicio, fecha}`, `{instancia, fecha}` |
| **Total** | **~250,500** | |

Los campos son el acuerdo con la API ([api.md](api.md#colecciones-de-mongodb-que-escribe-la-api-acuerdo-con-mariel)); `envio_id` y `cliente_id` siempre numéricos porque `envio_id` es la shard key.

### Validadores en modo aviso

Cada colección tiene un `$jsonSchema` con sus campos obligatorios, pero con **`validationAction: 'warn'`**: si llega un documento con otra forma, Mongo lo **acepta** y deja una advertencia en su log. Así un cambio en la API nunca tumba una operación del negocio durante la demo, pero sí queda registro. Para verlo:

```bash
docker logs mongo-shard | grep -i validation
```

### Por qué `envio_id` hasheado como shard key

- **Hasheado** reparte los eventos de forma pareja: los `envio_id` crecen siempre hacia arriba, y con una llave creciente todos los eventos nuevos caerían en el mismo chunk (el último), que es justo el problema que el sharding debe evitar.
- Como la llave es el **envío**, todos los eventos de un envío caen en el mismo chunk: consultar el historial de una guía es una consulta dirigida a un shard, no una pregunta a todos (*scatter-gather*).
- La contra: no se pueden hacer consultas por rango de `envio_id` dirigidas, pero el sistema nunca consulta así (siempre es un envío concreto o un rango de fechas).

## Comprobaciones

```bash
# Estado del cluster: shards registrados y colecciones shardeadas
docker exec -it mongo-config mongosh --quiet \
  "mongodb://admin:CLAVE@127.0.0.1:27017/?authSource=admin" --eval 'sh.status()'

# Estado del replica set del shard (quién es PRIMARY)
docker exec -it mongo-shard mongosh --quiet \
  "mongodb://admin:CLAVE@127.0.0.1:27018/?authSource=admin&directConnection=true" \
  --eval 'rs.status().members.map(m => m.name + " " + m.stateStr)'

# Conteo por colección y reparto de chunks
docker exec -it mongo-config mongosh --quiet \
  "mongodb://admin:CLAVE@127.0.0.1:27017/paqueteria?authSource=admin" --eval '
    db.getCollectionNames().forEach(c => print(c, db[c].countDocuments()));
    printjson(db.eventos_rastreo.getShardDistribution());'
```

## Prueba de falla: se cae un miembro del shard

1. `docker stop mongo-shard` en la PC del PRIMARY (o apagar la PC).
2. En unos segundos `rs.status()` muestra a otro miembro como PRIMARY; en Grafana, el panel "Estado del replica set de MongoDB" cambia de color y salta la alerta `MongoCaido`.
3. La API sigue operando: el driver reintenta y las escrituras entran en el nuevo primario. En la respuesta pueden aparecer `advertencias` si justo le tocó a un evento de rastreo (las escrituras en Mongo no se revierten, ver [decisiones.md](../decisiones.md)).
4. `docker start mongo-shard`: el miembro se reincorpora solo y se pone al día con el oplog.

Otras fallas que conviene ensayar:

| Falla | Qué debe pasar |
|---|---|
| `docker stop mongos` en PC1 | La API de PC1 sigue trabajando con el mongos de PC2 (el driver cambia solo) |
| `docker stop mongo-config` en una PC | El cluster sigue operando: quedan 2 de 3 config servers, hay mayoría |
| `docker stop mongo-config` en dos PCs | El catálogo pierde mayoría: no se pueden crear colecciones ni mover chunks. Se recupera al levantar una |
| Caen 2 de 3 miembros del shard | El que queda pasa a SECONDARY: solo lectura. Se recupera al levantar otro |

## Probado en simulación

Antes de las 3 PCs se puede levantar el cluster completo en una sola máquina con [`despliegue/local/mongo-cluster/`](../../despliegue/local/mongo-cluster/docker-compose.yml) (3 config servers + 3 nodos de shard + mongos, en red bridge con nombres de contenedor). El mismo `iniciar-cluster.sh` sirve, pasándole los nombres de los contenedores:

```bash
cd despliegue/local/mongo-cluster
bash ../../../scripts/mongo/generar-keyfile.sh
docker compose --env-file ../../../.env up -d
ENV_FILE=../../../.env \
  CONTENEDOR_CONFIG=cfg1 CONTENEDOR_SHARD=shard1 \
  MONGO_CONFIG_HOSTS=cfg1:27019,cfg2:27019,cfg3:27019 \
  MONGO_SHARD_HOSTS=shard1:27018,shard2:27018,shard3:27018 \
  MONGO_MONGOS=mongos:27017 \
  bash ../../../scripts/mongo/iniciar-cluster.sh
```

Después, con `MONGO_HOSTS=127.0.0.1:27017` en el entorno local, el generador y la API trabajan contra ese cluster.
