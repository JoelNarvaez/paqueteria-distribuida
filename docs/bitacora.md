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
