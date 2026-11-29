# Pendientes por definir

## Bloquean el siguiente paso

- [ ] RAM, sistema operativo y dueño de cada una de las 3 PCs
- [x] Decidir instalación: **VM Ubuntu + Docker** (2026-11-27). Falta confirmar que la RAM alcanza
- [ ] ¿Hay un router o switch propio para la demo?

## Por confirmar

- [ ] MySQL Group Replication con 3 nodos
- [x] Monitoreo en PC3 (confirmado con Mariel, 2026-11-28)
- [ ] API en PC1 con respaldo en PC2
- [ ] Backend en Node.js (confirmar con el compañero)
- [ ] Nombre y cuenta de GitHub del repositorio (propuesta: `paqueteria-distribuida`, privado)
- [ ] Reparto del trabajo propuesto en [reparto.md](reparto.md) (confirmar con Mariel)
- [ ] Fecha exacta de entrega

## Por definir más adelante

- [x] Qué estados van en cada región → [modelo-datos.md](modelo-datos.md#regiones)
- [x] Failover de PostgreSQL: script de promoción + reintegración ([instalacion/postgres.md](instalacion/postgres.md))
- [x] Pago si falla la factura: 3 intentos y luego compensación ([instalacion/api.md](instalacion/api.md))
- [x] Versiones exactas de cada motor: MySQL 8.4, Router 8.4, PostgreSQL 17, Node 22, **MongoDB 8.0, Prometheus 3.13.3, Grafana 13.3.1** y los exporters ([inventario.md](inventario.md))
- [x] Herramienta del simulador: **Node 22 con `fetch`**, propio ([decisiones.md](decisiones.md), [instalacion/simulador.md](instalacion/simulador.md))
- [x] Métricas y tableros de Grafana: 2 tableros provisionados ([instalacion/monitoreo.md](instalacion/monitoreo.md#tableros))
- [ ] Lista de pruebas de fallas a ensayar antes de la demo

## Abierto por la parte de MongoDB, monitoreo y simulador (2026-11-28)

- [ ] Descargar todas las imágenes de Docker **con internet** antes de la demo (`docker compose ... pull` en las 3 PCs): la red propia del día no tendrá salida
- [ ] Revisar en las 3 PCs que la RAM alcance con los procesos de Mongo y los exporters (3 contenedores de Mongo + 4 o 5 exporters por PC)
- [ ] Confirmar que `mysql_perf_schema_replication_group_member_info` y `mongodb_mongod_replset_my_state` existen con esos nombres en las versiones instaladas de los exporters (si no, ajustar los dos paneles)
- [ ] Decidir si se agrega un segundo shard de MongoDB (queda como extra si sobra tiempo)
- [ ] Capturas de pantalla de Grafana durante una prueba de falla, para el entregable
