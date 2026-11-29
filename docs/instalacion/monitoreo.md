# Instalación — Monitoreo (Prometheus + Grafana + exporters)

Responsable: Mariel. Versiones: **Prometheus 3.13.3**, **Grafana 13.3.1**, `node_exporter` 1.12.1, `mysqld_exporter` 0.20.0, `postgres_exporter` 0.21.1, `mongodb_exporter` 0.49.

## Qué se monta

| PC | Servicio | Puerto |
|---|---|---|
| PC3 | Prometheus (recolección y alertas) | 9090 |
| PC3 | Grafana (tableros) | 3000 |
| PC1, PC2, PC3 | `node_exporter` (CPU, RAM, disco, red) | 9100 |
| PC1, PC2, PC3 | `mysqld_exporter` | 9104 |
| PC2, PC3 | `postgres_exporter` | 9187 |
| PC1, PC2, PC3 | `mongodb_exporter` del nodo del shard | 9216 |
| PC1, PC2, PC3 | `mongodb_exporter` del config server | 9217 |
| PC1, PC2 | `mongodb_exporter` de mongos | 9218 |
| PC1, PC2 | API: sus propias métricas en `/metricas` | 8080 |

**Cómo funciona:** cada servicio publica sus números en una página de texto; el Prometheus de PC3 la consulta cada 15 s (*scrape*) y guarda la serie de tiempo. Grafana no guarda datos: le pregunta a Prometheus al dibujar cada panel.

**Por qué en PC3:** en las pruebas de fallas se tumban los primarios (PC1 y PC2). Si el monitoreo viviera ahí, se perdería justo cuando hay que mostrar la caída. PC3 solo tiene réplicas.

### Las IPs no están en `prometheus.yml`

`prometheus.yml` no lleva direcciones: cada trabajo lee su lista de objetivos de `config/monitoreo/objetivos/*.json`, que genera `scripts/monitoreo/generar-objetivos.sh` a partir del `.env`. Así las IPs siguen viviendo en un solo lugar y, si cambian, basta regenerar los archivos: Prometheus los **recarga solo**, sin reiniciarse (`file_sd_configs`).

Cada objetivo trae etiquetas `equipo` (pc1/pc2/pc3) y `rol` (primario, standby, shard, config, mongos), que son las que usan los tableros y las alertas para decir **en qué PC** pasó cada cosa.

## Pasos

**1. Crear los usuarios de solo lectura de los exporters.** En PC1 y en PC2 (cada una hace lo que le toca):

```bash
bash scripts/monitoreo/crear-usuarios-exporters.sh
```

- MySQL: usuario con `PROCESS`, `REPLICATION CLIENT` y `SELECT`, creado por el Router (siempre pega en el primario) y replicado a los 3 nodos.
- PostgreSQL: rol con `pg_monitor` (el rol que trae PostgreSQL para esto), creado en el primario y replicado por el WAL.
- MongoDB: lo crea `scripts/mongo/iniciar-cluster.sh`; aquí solo se verifica que funcione.

Ninguno de los tres puede modificar datos.

**2. Levantar los exporters en las 3 PCs:**

```bash
docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d
```

**3. En PC3**, generar los objetivos y levantar Prometheus y Grafana:

```bash
bash scripts/monitoreo/generar-objetivos.sh
docker compose --env-file .env -f despliegue/pc3/docker-compose.yml up -d prometheus grafana
```

**4. Comprobar:**

- Objetivos: `http://192.168.50.13:9090/targets` — todos deben estar **UP**.
- Alertas: `http://192.168.50.13:9090/alerts`.
- Grafana: `http://192.168.50.13:3000` (usuario y contraseña del `.env`). Los dos tableros aparecen solos en la carpeta **Paquetería**.

## Tableros

Se cargan por *provisioning* desde `config/monitoreo/grafana/dashboards/` (versionados en el repo).

**01 · Infraestructura** — objetivos arriba y caídos, línea de tiempo de disponibilidad de cada servicio, CPU, RAM, disco libre, carga y red por equipo.

**02 · Bases de datos y API** — estado de MySQL, PostgreSQL y MongoDB; transacciones por segundo totales y por operación del proceso de negocio; latencia p50 y p95 de la API; errores por código HTTP; miembros ONLINE de Group Replication; commits/s de PostgreSQL y retraso de la réplica; estado del replica set de MongoDB y sus operaciones por segundo; conexiones a cada gestor.

El panel más útil para la demo es la **línea de tiempo de disponibilidad**: muestra el segundo exacto en que un servicio se cayó y en el que volvió.

> Si se editan los tableros en la interfaz de Grafana, hay que exportarlos (**Dashboard → Export → Save to file**) y reemplazar el JSON del repo; si no, al reiniciar vuelve la versión del archivo.

> Un panel vacío casi siempre significa que esa métrica se llama distinto en la versión del exporter que se instaló. Se busca el nombre real en `http://PC3:9090` → **Graph** → explorador de métricas, y se corrige la expresión del panel. Los más sensibles a esto son los de Group Replication (MySQL) y los de estado del replica set (MongoDB).

## Métricas de la API

Los exporters miden las bases y el equipo, pero las **transacciones por segundo** y la **latencia** del proceso de negocio solo las conoce la API. Por eso publica sus propias métricas en `GET /metricas` ([`api/src/metricas.js`](../../api/src/metricas.js)):

| Métrica | Qué es |
|---|---|
| `api_peticiones_total{servicio,codigo,resultado}` | contador de operaciones por paso del proceso y código HTTP |
| `api_peticiones_duracion_segundos{servicio,resultado}` | histograma de latencia (cortes hasta 10 s, porque durante un failover la API reintenta) |
| `api_proceso_*` | CPU, memoria y event loop del proceso Node |

La etiqueta `servicio` usa el patrón de la ruta (`POST /api/envios/:id/pago`), nunca el id real: con el id habría una serie por envío y Prometheus se llenaría de series inútiles.

La instrumentación va en el mismo middleware que ya escribía la bitácora en Mongo, así que cada petición queda registrada en los dos lados: en `bitacora_api` para revisarla con detalle y en Prometheus para graficarla.

## Alertas

En `config/monitoreo/reglas-alertas.yml`. **No hay Alertmanager**: el proyecto no pide notificaciones, así que las alertas se ven en Prometheus → *Alerts*. En la demo sirven para mostrar en qué momento se detectó la falla y cuándo se dio por recuperada.

| Alerta | Condición |
|---|---|
| `ObjetivoCaido` | `up == 0` por 1 min (cualquier exporter) |
| `MySQLCaido` / `PostgresCaido` / `MongoCaido` | el gestor no responde por 1 min |
| `MongoSinPrimario` | ningún miembro reporta estado 1 (PRIMARY) |
| `PostgresReplicaAtrasada` | el standby va más de 60 s detrás |
| `ApiConErrores` | más de 1 error/s sostenido 2 min |
| `ApiLenta` | p95 de la API arriba de 1.5 s por 5 min |
| `DiscoBajo` / `MemoriaBaja` | menos de 15 % de disco o 10 % de RAM |

## Prueba de falla: se cae un servicio monitoreado

1. Con el simulador corriendo (`npm run demo` en `simulador/`), abrir el tablero 01 en Grafana.
2. `docker stop mysql` en PC1.
3. En menos de 30 s: el panel de disponibilidad marca `mysql · pc1` en rojo, en el tablero 02 suben los errores de la API (503) y la latencia p95, y a los 60 s se dispara `ObjetivoCaido`.
4. `docker start mysql`: los paneles vuelven a verde y la alerta se resuelve.

Esa secuencia (caída → detección → recuperación) es la evidencia del rubro de monitoreo, y conviene capturarla en pantalla para el entregable.

## Notas de operación

- Prometheus guarda 30 días de historia en el volumen `prometheus` (`--storage.tsdb.retention.time=30d`).
- Recargar la configuración sin reiniciar: `curl -X POST http://127.0.0.1:9090/-/reload` (ya está habilitado con `--web.enable-lifecycle`).
- Las imágenes están fijadas a una versión exacta. Hay que **descargarlas con internet antes de la demo** (`docker compose ... pull`), porque en la red propia del día de la presentación probablemente no haya salida. Si una etiqueta ya no existe, se ajusta en el compose y se anota la versión real en [inventario.md](../inventario.md).
