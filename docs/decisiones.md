# Decisiones

Registro de decisiones del proyecto, con las alternativas evaluadas y por qué se descartaron.

**Estado:** ✅ decidida · 🟡 propuesta, falta confirmar

---

## 2026-11-11 — Temática: paquetería y rastreo de envíos ✅

**Alternativas evaluadas:**

- *Marketplace (flujo de compra)* — es la propuesta de ejemplo del profesor; se pidió una temática propia.
- *Red de clínicas / citas médicas* — buena justificación de la fragmentación vertical por privacidad, pero un sistema real guardaría el expediente en relacional o en estándares médicos (MongoDB se siente forzado), y miles de citas por segundo no es una carga realista para el simulador.
- *Transporte de autobuses* — el GPS justifica muy bien MongoDB, pero el núcleo (corridas y asientos) se parece a un sistema de reservaciones y aporta menos.

**Por qué paquetería:** cada gestor se justifica por la naturaleza del dato, la fragmentación horizontal por región refleja la operación real, el volumen de eventos hace realista el simulador y es el caso más cercano a ingeniería de datos real.

## 2026-11-11 — Seguir la arquitectura del profesor con mejoras puntuales ✅

Es contra lo que se evalúa. Solo se cambia lo que tenga una razón técnica defendible (ver [arquitectura.md](arquitectura.md)).

## 2026-11-11 — Las bases no se conectan entre sí ✅

Lo indica el diagrama del profesor: toda operación pasa por la API. Entre gestores solo se guardan IDs; las llaves foráneas existen únicamente dentro de cada gestor.

## 2026-11-11 — Fragmentación vertical de `clientes` por frecuencia de acceso (MySQL) ✅

Fragmentos `clientes_contacto` (se lee en cada envío) y `clientes_fiscal` (solo al facturar). **Alternativa:** fragmentar por privacidad de datos; se prefirió la frecuencia de acceso por ser la justificación clásica de la fragmentación vertical.

## 2026-11-11 — Fragmentación horizontal de `envios` por región (PostgreSQL) ✅

Cuatro fragmentos: norte, bajío, centro y sur, con particionamiento nativo `LIST`. Refleja los centros regionales de una paquetería. **Pendiente:** qué estados van en cada región.

## 2026-11-11 — MongoDB con 1 shard y `envio_id` hasheado como shard key ✅

Un shard (replica set en las 3 PCs) más config servers y mongos es lo que pide el profesor. **Alternativa:** 2 shards — queda como extra si sobra tiempo, porque triplica los procesos de Mongo por PC.

## 2026-11-11 — Pago (PostgreSQL) y factura (MySQL) coordinados por la API ✅

Si un gestor cae a la mitad, la API reintenta o revierte el pago. Se documenta como el manejo de errores entre gestores.

## 2026-11-11 — MySQL Group Replication con 3 nodos 🟡

**Alternativas:** 2 nodos como en el diagrama (si cae uno, el otro pierde la mayoría y se bloquea), o replicación asíncrona con promoción manual (más simple, pero no se recupera sola). Con 3 nodos el failover es automático y MySQL Router dirige a la API al primario.

## 2026-11-11 — Monitoreo en PC3 🟡

**Alternativa:** PC1, como en el diagrama. Se descartó porque si tumban PC1 en las pruebas se pierde justo el monitoreo que debe mostrar la falla; PC3 solo tiene réplicas.

## 2026-11-11 — API en PC1 con respaldo en PC2 🟡

El diagrama no indica dónde corre. En una sola PC sería un punto único de falla.

## 2026-11-11 — Red propia con IPs fijas 🟡

La red de la universidad suele aislar equipos entre sí. Se lleva un router o switch propio a la demo.

## 2026-11-11 — Forma de instalación: VM Ubuntu o Windows nativo ✅ (2026-11-27: VM Ubuntu + Docker)

- *Windows + todo en Docker* — **descartada.** Los contenedores ven una IP interna de Docker, no la IP real de la PC. Para MongoDB y PostgreSQL tiene arreglo, pero Group Replication probablemente valida que la dirección configurada sea local y no arrancaría (sin verificar).
- *VM Ubuntu Server por PC + Docker* — preferida: red en modo puente, snapshots, máquinas idénticas, scripts en bash. Necesita 12–16 GB de RAM por PC.
- *Windows + bases nativas* — respaldo si la RAM no alcanza para VMs.

Se decide al conocer la RAM de cada PC.

**2026-11-27:** Joel eligió **VM Ubuntu + Docker** con `network_mode: host`. Así cada contenedor usa la IP real de la VM, lo que resuelve el problema de Group Replication con las IPs internas de Docker.

## 2026-11-11 — Backend en Node.js 🟡

Es el stack de Joel. Falta confirmarlo con el compañero.

## 2026-11-11 — Repositorio y forma de trabajo ✅

- Un repositorio con documentación, configuración, scripts y código; cada PC hace `git pull` y queda igual.
- `main` siempre funcional, ramas `feature/...` y Pull Requests revisados por el otro integrante (también prepara la defensa individual).
- Contraseñas en `.env` local, nunca en el repo.
- Todo en español.

## 2026-11-11 — Reparto: Joel (MySQL, PostgreSQL, API) y Mariel (MongoDB, monitoreo, simulador) 🟡

Cada quien es dueño de partes completas de punta a punta; infraestructura, integración, pruebas de fallas y entregable se hacen en conjunto. **Alternativa:** repartir por capas (uno toda la infraestructura, otro todo el código); se descartó porque deja a uno sin dominar las bases para la defensa individual. Detalle en [reparto.md](reparto.md).

## 2026-11-27 — Group Replication administrado como InnoDB Cluster (MySQL Shell) ✅

MySQL Router solo puede autoconfigurarse (*bootstrap*) contra un cluster con metadatos de InnoDB Cluster. Con GR configurado "a mano" habría que darle al Router una lista fija de nodos, y entonces no sabría cuál es el primario. InnoDB Cluster **es** Group Replication (single-primary, 3 nodos), más los metadatos que crea MySQL Shell (`dba.createCluster`), que ya viene en la imagen `mysql:8.4`.

- *GR manual con `group_replication_*` en el .cnf* — descartada: más pasos, más fácil equivocarse y el Router no se autoconfigura.
- Los nodos 2 y 3 se agregan por **clonación**: copia completa del primario que borra las transacciones locales del nodo nuevo (la causa típica de que un nodo no se pueda unir al grupo).

## 2026-11-27 — Parámetros de MySQL en el `command` del compose, no en un .cnf ✅

MySQL ignora un .cnf con permisos 777, y así quedan los archivos montados desde Windows o desde carpetas compartidas de VirtualBox. Se detectó en la simulación local.

## 2026-11-27 — Failover de PostgreSQL manual por script + protección en la API ✅

- *Patroni / repmgr (automático)* — descartado por ahora: agrega etcd o un servicio extra en cada PC, demasiada configuración para 2 nodos.
- **Elegido:** `scripts/postgres/promover-standby.sh` (`pg_promote`) y `reintegrar-como-standby.sh` (vuelve a clonar el primario viejo). La API revisa todos los nodos y usa el primario con el **timeline más alto**. Así, si el primario viejo se enciende antes de reintegrarlo (dos primarios), la API sigue escribiendo en el correcto.

## 2026-11-27 — Pago + factura: compensación (saga) con factura idempotente ✅

Pago en Postgres → factura en MySQL con 3 intentos (esperas de 1 s y 2 s) → si falla, el pago queda `revertido` y el envío vuelve a `creado`. `facturas.envio_id` es UNIQUE, así que un reintento nunca duplica la factura. Un índice parcial en `pagos` impide dos pagos `aprobado` del mismo envío.

- *Two-phase commit (XA)* — descartado: MySQL y PostgreSQL no comparten coordinador de transacciones, y una PC caída dejaría transacciones colgadas.

## 2026-11-27 — Escrituras en MongoDB después de confirmar la parte SQL ✅

Si Mongo falla, la operación no se revierte (los eventos son informativos): se reporta en `advertencias` y queda en la bitácora. Revertir un envío ya creado porque falló un evento de rastreo sería peor para el negocio.

## 2026-11-27 — Región de un envío = región de la dirección de origen ✅

La sucursal que recolecta y opera el envío es la de la región de origen. Los estados de cada región están en [modelo-datos.md](modelo-datos.md#regiones).
