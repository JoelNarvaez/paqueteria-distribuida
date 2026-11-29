# Bitácora de problemas y soluciones

Entregable: cada problema encontrado durante la instalación, configuración o pruebas, con su causa y solución.

## Formato

```
## AAAA-MM-DD — Título corto del problema
- Servicio / equipo:
- Síntoma: qué se vio (mensaje de error exacto si lo hay)
- Causa:
- Solución:
- Quién lo resolvió:
```

---

## 2026-11-27 — MySQL ignora el archivo de configuración del cluster
- Servicio / equipo: MySQL (simulación local en Docker Desktop)
- Síntoma: `[Warning] World-writable config file '/etc/mysql/conf.d/cluster.cnf' is ignored.`
- Causa: los archivos montados desde Windows aparecen con permisos 777, y MySQL ignora un .cnf que cualquiera puede escribir.
- Solución: los parámetros (`gtid-mode`, `enforce-gtid-consistency`, etc.) se pasan en el `command` del compose.
- Quién lo resolvió: Joel

## 2026-11-27 — MySQL Shell intenta entrar como root sin contraseña
- Servicio / equipo: MySQL Shell dentro del contenedor (script del cluster)
- Síntoma: `MySQL Error 1045 (28000): Access denied for user 'root'@'localhost' (using password: NO)`
- Causa: `mysqlsh` sin parámetros de conexión intenta abrir una sesión por defecto al arrancar.
- Solución: se le da una sesión explícita (`--host=127.0.0.1 --user=root --password=...`).
- Quién lo resolvió: Joel

## 2026-11-27 — pg_basebackup se queda en "waiting for checkpoint"
- Servicio / equipo: PostgreSQL, al reintegrar un primario viejo como standby
- Síntoma: el standby no arranca y el log se queda en `waiting for checkpoint`.
- Causa: por defecto `pg_basebackup` espera el siguiente checkpoint programado del primario (hasta 5 min).
- Solución: `--checkpoint=fast` en `config/postgres/entrypoint.sh`.
- Quién lo resolvió: Joel

## 2026-11-28 — El `.env` copiado del ejemplo llegaba con CRLF
- Servicio / equipo: todos los scripts que hacen `source .env` (cluster de MySQL, cluster de Mongo, objetivos de Prometheus)
- Síntoma: `$'\r': command not found` al correr un script, o IPs con un `\r` pegado al final (`192.168.50.11\r`), que hacen fallar la conexión sin un error claro.
- Causa: `.gitattributes` fuerza LF en `*.env`, pero ese patrón **no cuadra con `.env.example`** (termina en `.example`). El archivo quedaba con CRLF y el `.env` copiado de él heredaba los CRLF.
- Solución: regla explícita `.env.example text eol=lf` (y `*.json text eol=lf`), y el archivo normalizado a LF. Si a alguien le vuelve a pasar con su `.env` local: `sed -i 's/\r$//' .env`.
- Quién lo resolvió: Mariel

## 2026-11-28 — `mongos` se reinicia en bucle antes de armar el cluster
- Servicio / equipo: MongoDB, contenedor `mongos` en PC1 y PC2
- Síntoma: el contenedor arranca y muere una y otra vez; en el log, que no puede alcanzar el replica set de configuración.
- Causa: `mongos` no puede arrancar si el replica set de los config servers todavía no existe (`rs.initiate()` se corre después).
- Solución: no es un error. Con `restart: unless-stopped` el contenedor se levanta solo en cuanto `scripts/mongo/iniciar-cluster.sh` inicia el replica set de configuración. Queda documentado en [instalacion/mongodb.md](instalacion/mongodb.md) para no perder tiempo buscándole.
- Quién lo resolvió: Mariel
