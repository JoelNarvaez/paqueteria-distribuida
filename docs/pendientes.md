# Pendientes por definir

## Bloquean el siguiente paso

- [ ] RAM, sistema operativo y dueño de cada una de las 3 PCs
- [x] Decidir instalación: **VM Ubuntu + Docker** (2026-11-27). Falta confirmar que la RAM alcanza
- [ ] ¿Hay un router o switch propio para la demo?

## Por confirmar

- [ ] MySQL Group Replication con 3 nodos
- [ ] Monitoreo en PC3
- [ ] API en PC1 con respaldo en PC2
- [ ] Backend en Node.js (confirmar con el compañero)
- [ ] Nombre y cuenta de GitHub del repositorio (propuesta: `paqueteria-distribuida`, privado)
- [ ] Reparto del trabajo propuesto en [reparto.md](reparto.md) (confirmar con Mariel)
- [ ] Fecha exacta de entrega

## Por definir más adelante

- [x] Qué estados van en cada región → [modelo-datos.md](modelo-datos.md#regiones)
- [x] Failover de PostgreSQL: script de promoción + reintegración ([instalacion/postgres.md](instalacion/postgres.md))
- [x] Pago si falla la factura: 3 intentos y luego compensación ([instalacion/api.md](instalacion/api.md))
- [ ] Versiones exactas de cada motor (Joel: MySQL 8.4, Router 8.4, PostgreSQL 17, Node 22; faltan MongoDB y monitoreo)
- [ ] Herramienta del simulador de transacciones
- [ ] Qué métricas y dashboards se muestran en Grafana
- [ ] Lista de pruebas de fallas a ensayar antes de la demo
