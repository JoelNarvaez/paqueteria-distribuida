# Inventario

Entregable: equipos, direcciones, puertos y versiones. Se llena con los datos reales al instalar; lo marcado `[completar]` aún no existe.

## Equipos

| Equipo | Responsable | Sistema operativo | RAM | CPU | IP |
|---|---|---|---|---|---|
| PC1 | [completar] | [completar] | [completar] | [completar] | [completar] (propuesta 192.168.50.11) |
| PC2 | [completar] | [completar] | [completar] | [completar] | [completar] (propuesta 192.168.50.12) |
| PC3 | [completar] | [completar] | [completar] | [completar] | [completar] (propuesta 192.168.50.13) |

## Servicios

| Servicio | Equipo | Puerto | Versión | Rol |
|---|---|---|---|---|
| MySQL | PC1 | 3306 | 8.4 LTS | Primario (Group Replication) |
| MySQL | PC2 | 3306 | 8.4 LTS | Miembro |
| MySQL | PC3 | 3306 | 8.4 LTS | Miembro |
| MySQL Router | PC1, PC2 | 6446 / 6447 | 8.4 | Enrutamiento a primario / lectura |
| PostgreSQL | PC2 | 5432 | 17 | Primario |
| PostgreSQL | PC3 | 5432 | 17 | Standby |
| Mongo shard | PC1, PC2, PC3 | 27018 | 8.0 | Replica set del shard (`shard_paqueteria`) |
| Mongo config | PC1, PC2, PC3 | 27019 | 8.0 | Replica set de configuración (`cfg_paqueteria`) |
| mongos | PC1, PC2 | 27017 | 8.0 | Router |
| API | PC1, PC2 | 8080 | Node.js 22 | Principal / respaldo (métricas en `/metricas`) |
| Prometheus | PC3 | 9090 | 3.13.3 | Recolección de métricas y alertas |
| Grafana | PC3 | 3000 | 13.3.1 | Tableros |
| node_exporter | PC1, PC2, PC3 | 9100 | 1.12.1 | CPU, RAM, disco y red del equipo |
| mysqld_exporter | PC1, PC2, PC3 | 9104 | 0.20.0 | Métricas de MySQL y de Group Replication |
| postgres_exporter | PC2, PC3 | 9187 | 0.21.1 | Métricas de PostgreSQL y retraso de la réplica |
| mongodb_exporter (shard) | PC1, PC2, PC3 | 9216 | 0.49 | Métricas del nodo del shard |
| mongodb_exporter (config) | PC1, PC2, PC3 | 9217 | 0.49 | Métricas del config server |
| mongodb_exporter (mongos) | PC1, PC2 | 9218 | 0.49 | Métricas del router |

## Usuarios de cada gestor

| Gestor | Usuario | Permisos | Lo usa |
|---|---|---|---|
| MySQL | `MYSQL_APP_USER` | SELECT/INSERT/UPDATE/DELETE en `paqueteria` | la API |
| MySQL | `MYSQL_REPL_USER` | administración del cluster | MySQL Shell / InnoDB Cluster |
| MySQL | `MYSQL_EXPORTER_USER` | PROCESS, REPLICATION CLIENT, SELECT | mysqld_exporter |
| PostgreSQL | `POSTGRES_APP_USER` | datos de `paqueteria` | la API |
| PostgreSQL | `POSTGRES_REPL_USER` | REPLICATION | el standby |
| PostgreSQL | `POSTGRES_EXPORTER_USER` | `pg_monitor` | postgres_exporter |
| MongoDB | `MONGO_ROOT_USER` | `root` | administración y scripts |
| MongoDB | `MONGO_APP_USER` | `readWrite` en `paqueteria` | la API |
| MongoDB | `MONGO_EXPORTER_USER` | `clusterMonitor`, `read` en `local` | mongodb_exporter |
| Grafana | `GRAFANA_ADMIN_USER` | administrador de Grafana | las personas |

Las contraseñas están en el `.env` (no se versiona). Entre los miembros de MongoDB la autenticación es con **keyfile** (`config/mongo/keyfile`, idéntico en las 3 PCs, fuera del repositorio).
