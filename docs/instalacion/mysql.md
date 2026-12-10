# Instalación — MySQL (InnoDB Cluster de 3 nodos + MySQL Router)

Responsable: Joel. Versión: **MySQL 8.4 LTS** (imagen `mysql:8.4`) y **MySQL Router 8.4** (`container-registry.oracle.com/mysql/community-router:8.4`).

## Qué se monta

| PC | Servicio | Rol |
|---|---|---|
| PC1 | `mysql` + `mysql-router` | Primario inicial + router de la API principal |
| PC2 | `mysql` + `mysql-router` | Secundario + router de la API de respaldo |
| PC3 | `mysql` | Secundario |

**InnoDB Cluster** es Group Replication (GR) administrado con MySQL Shell: además de replicar, guarda metadatos del cluster. Esos metadatos son los que le permiten a MySQL Router saber cuál nodo es el primario. Con GR "a mano", sin metadatos, el Router no puede autoconfigurarse.

- Modo **single-primary**: un nodo acepta escrituras y los otros dos son de solo lectura.
- Si cae el primario, los dos que quedan tienen mayoría (2 de 3) y eligen un nuevo primario solos.
- La API se conecta a `127.0.0.1:6446` (Router de su misma PC), y el Router la manda al primario vigente.
- Comunicación de GR: stack `MYSQL` (el default de 8.4), que usa el mismo puerto 3306. **No hace falta abrir el 33061.**

### Por qué `network_mode: host`

Cada nodo de GR anuncia una dirección (`report_host`) a la que los otros se conectan. Con la red normal de Docker esa dirección sería una IP interna del contenedor que las otras PCs no alcanzan. Con `network_mode: host` el contenedor usa directamente la IP de la VM. Por eso esto funciona en VM Ubuntu y no en Docker Desktop de Windows.

### Por qué la configuración va en `command` y no en un `.cnf`

MySQL **ignora** un archivo `.cnf` con permisos 777 (`World-writable config file ... is ignored`), y así aparecen los archivos montados desde Windows o desde una carpeta compartida de VirtualBox. Si se ignora, el cluster no arranca por falta de GTID. Pasar los parámetros en el `command` del compose evita el problema.

## Pasos

Requisitos: las 3 VMs con Docker, en la misma red, con IPs fijas, el repo clonado y el mismo `.env` en la raíz.

**1. En las 3 PCs**, levantar solo MySQL (desde la raíz del repo):

```bash
docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d mysql
```

**2. En PC1**, armar el cluster (una sola vez):

```bash
bash scripts/mysql/crear-cluster.sh
```

El script:
1. Carga `bd/mysql/01-esquema.sql` y crea el usuario de la app (`MYSQL_APP_USER`, solo SELECT/INSERT/UPDATE/DELETE).
2. Con MySQL Shell (`scripts/mysql/crear-cluster.js`): configura los 3 nodos, crea la cuenta administradora (`MYSQL_REPL_USER`), crea el cluster `paqueteria` en PC1 y agrega PC2 y PC3 por **clonación**.

La clonación copia el primario completo al nodo nuevo y lo reinicia. Eso descarta cualquier transacción local que trajera el nodo (por ejemplo, la creación del usuario root al inicializar la imagen), que de otro modo impediría su unión al grupo. Al final se imprime el estado, con los 3 nodos en `ONLINE`.

**3. En PC1 y PC2**, levantar el Router y la API:

```bash
docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d
```

El Router hace *bootstrap* contra el MySQL de su misma PC: lee los metadatos, crea su propia cuenta y empieza a escuchar en 6446 (escritura) y 6447 (lectura).

**4. Cargar los datos de prueba** (desde PC1 o PC2, ver [api.md](api.md#datos-de-prueba)).

## Comprobaciones

```bash
# Estado del cluster (desde cualquier PC)
docker exec -it mysql mysqlsh --js -u root -h 127.0.0.1 -e "print(dba.getCluster().status())"

# ¿A qué nodo manda el Router las escrituras?
docker exec -it mysql mysql -uroot -p -h 127.0.0.1 -P 6446 -e "SELECT @@report_host"
```

## Prueba de falla: caída del primario

1. `docker stop mysql` en PC1 (o apagar la PC).
2. En unos segundos `status()` muestra a PC2 o PC3 como `PRIMARY`.
3. La API sigue operando: el Router redirige y la API reintenta la factura si el failover la alcanzó a mitad de camino.
4. Al volver a levantar el nodo (`docker start mysql`), se reincorpora solo como secundario.

Si caen los 3 nodos a la vez (apagón), el grupo no arranca solo. Se recupera con:

```bash
docker exec -it mysql mysqlsh --js -u root -h 127.0.0.1 -e "dba.rebootClusterFromCompleteOutage()"
```

## Probado en simulación

Se comprobó en una PC con 3 contenedores en red bridge (nombres en lugar de IPs): creación del cluster con clonación, bootstrap del Router contra un secundario, carga de 70k registros replicada en los 3 nodos y failover del primario con la API operando (el pago con factura pasó sin error).
