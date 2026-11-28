# Instalación — PostgreSQL (Streaming Replication + particionamiento)

Responsable: Joel. Versión: **PostgreSQL 17** (imagen `postgres:17`).

## Qué se monta

| PC | Rol |
|---|---|
| PC2 | Primario: recibe todas las escrituras |
| PC3 | Standby: copia del primario de solo lectura, que se actualiza en tiempo real |

- **Streaming Replication física**: el standby recibe el WAL (registro de cambios) del primario conforme se genera.
- **Replication slot** (`standby_pc3`): el primario guarda el WAL que el standby todavía no recibe, aunque este se caiga un rato. El límite es `max_slot_wal_keep_size=4GB`, para que un standby caído mucho tiempo no llene el disco.
- **Fragmentación horizontal**: `envios` está particionada por región (`envios_norte`, `envios_bajio`, `envios_centro`, `envios_sur`). Ver [modelo-datos.md](../modelo-datos.md).

## Archivos

| Archivo | Qué hace |
|---|---|
| `config/postgres/entrypoint.sh` | Si `PG_ROL=standby` y no hay datos, clona el primario con `pg_basebackup -R` antes de arrancar |
| `config/postgres/initdb/00-roles.sh` | Primera vez del primario: crea el usuario de replicación, el de la app y la regla de `pg_hba.conf` |
| `bd/postgres/01-esquema.sql` | Primera vez del primario: crea las 5 tablas y las 4 particiones |
| `scripts/postgres/promover-standby.sh` | Failover: convierte el standby en primario |
| `scripts/postgres/reintegrar-como-standby.sh` | Regresa un primario viejo como standby del actual |

## Pasos

**1. En PC2** (primario), desde la raíz del repo:

```bash
docker compose --env-file .env -f despliegue/pc2/docker-compose.yml up -d postgres
```

La primera vez crea la base, los roles y el esquema.

**2. En PC3** (standby):

```bash
docker compose --env-file .env -f despliegue/pc3/docker-compose.yml up -d postgres
docker logs -f postgres     # debe decir: started streaming WAL from primary
```

El entrypoint espera a que PC2 responda, crea el slot, copia los datos con `pg_basebackup` y arranca en modo standby.

## Comprobaciones

```bash
# En PC2: ¿quién está replicando y con cuánto retraso?
docker exec -it postgres psql -U postgres -c "SELECT client_addr, state, replay_lag FROM pg_stat_replication"

# En PC3: debe decir t (está en recuperación = standby)
docker exec -it postgres psql -U postgres -c "SELECT pg_is_in_recovery()"

# Cuántos envíos hay en cada fragmento
docker exec -it postgres psql -U postgres -d paqueteria -c "SELECT tableoid::regclass, count(*) FROM envios GROUP BY 1"
```

## Prueba de falla: caída del primario (failover)

PostgreSQL no promueve el standby solo; se hace con un script (decisión en [decisiones.md](../decisiones.md)).

1. Cae PC2 (`docker stop postgres` o apagar la PC). Las operaciones que escriben en Postgres responden **503**.
2. En PC3:
   ```bash
   bash scripts/postgres/promover-standby.sh
   ```
3. La API detecta el nuevo primario en su siguiente consulta, sin reiniciarla.

**Al recuperar PC2**, Docker vuelve a encender su Postgres **como primario**, y habría dos primarios (*split-brain*). La API se protege eligiendo el de **timeline** más alto: cada promoción abre un timeline nuevo, así que gana PC3. Aun así, hay que reintegrar PC2 cuanto antes. En PC2:

```bash
bash scripts/postgres/reintegrar-como-standby.sh pc2 <IP_DE_PC3>
```

Esto borra los datos de PC2 y los vuelve a clonar desde PC3. Para regresar a la configuración original se repite al revés: promover PC2 y reintegrar PC3.

> Después de una promoción, los IDs nuevos de `envios` pueden brincar unos ~30 números. Es normal: PostgreSQL reserva valores de secuencia por bloques y el standby no sabe cuántos del último bloque se usaron.

## Probado en simulación

Se comprobó en una PC con contenedores en red bridge: standby creado con `pg_basebackup` y recibiendo WAL, promoción con el script, cambio automático de la API al nuevo primario, detección de dos primarios (eligió timeline 2 sobre 1) y reintegración del primario viejo como standby del nuevo.
