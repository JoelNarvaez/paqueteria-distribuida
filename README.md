# Paquetería Distribuida

Proyecto final de **Ingeniería de Datos** (UAA, 7.º semestre — Dr. en C. Sergio Galván Cruz). Entrega: 15 de diciembre 2026.

Sistema de paquetería y rastreo de envíos que usa **MySQL, PostgreSQL y MongoDB** de forma integrada, distribuido en **3 computadoras físicas** con fragmentación, replicación, recuperación ante fallas y monitoreo con Prometheus + Grafana.

## Documentación

| Documento | Contenido |
|---|---|
| [docs/proyecto.md](docs/proyecto.md) | Idea central, requisitos del profesor y proceso de negocio |
| [docs/modelo-datos.md](docs/modelo-datos.md) | Tablas y colecciones de cada gestor, fragmentación |
| [docs/arquitectura.md](docs/arquitectura.md) | Distribución de servicios por PC, puertos y red |
| [docs/decisiones.md](docs/decisiones.md) | Decisiones tomadas, alternativas y por qué |
| [docs/reparto.md](docs/reparto.md) | Qué hace Joel, qué hace Mariel y qué se hace en conjunto |
| [docs/pendientes.md](docs/pendientes.md) | Lo que falta definir |
| [docs/inventario.md](docs/inventario.md) | Equipos, IPs, puertos y versiones (entregable) |
| [docs/bitacora.md](docs/bitacora.md) | Problemas encontrados y soluciones (entregable) |
| `docs/instalacion/` | Procedimiento de instalación por servicio (entregable): [mysql](docs/instalacion/mysql.md) · [postgres](docs/instalacion/postgres.md) · [mongodb](docs/instalacion/mongodb.md) · [api](docs/instalacion/api.md) · [monitoreo](docs/instalacion/monitoreo.md) · [simulador](docs/instalacion/simulador.md) |

## Estructura del repositorio

```
docs/            Documentación y entregable digital
despliegue/      Lo que se levanta en cada máquina (pc1, pc2, pc3) y el entorno local
config/          Configuración de cada motor y del monitoreo (Prometheus, Grafana, keyfile)
scripts/         Inicializar replicación, sharding y failover, usuarios y objetivos
bd/              Esquemas de cada gestor y generador de datos de prueba
api/             Backend (coordina los tres gestores) y sus métricas
simulador/       Generador automático de transacciones
pruebas-fallas/  Scripts y checklist para las pruebas de fallas
```

## Puesta en marcha (orden)

Con las 3 VMs en red, Docker instalado, el repo clonado y el mismo `.env` en la raíz de cada una:

| # | Dónde | Comando | Detalle |
|---|---|---|---|
| 1 | las 3 | `docker compose --env-file .env -f despliegue/pcN/docker-compose.yml up -d mysql postgres` | PostgreSQL solo en PC2 y PC3 |
| 2 | PC1 | `bash scripts/mysql/crear-cluster.sh` | InnoDB Cluster de 3 nodos ([mysql](docs/instalacion/mysql.md)) |
| 3 | PC1 | `bash scripts/mongo/generar-keyfile.sh` y copiar el keyfile a PC2 y PC3 | ([mongodb](docs/instalacion/mongodb.md)) |
| 4 | las 3 | `docker compose ... up -d` (todo lo demás) | Mongo, mongos, Router, API, exporters, y en PC3 Prometheus y Grafana |
| 5 | PC1 | `bash scripts/mongo/iniciar-cluster.sh` | replica sets, usuarios, colecciones y sharding |
| 6 | PC1 y PC2 | `bash scripts/monitoreo/crear-usuarios-exporters.sh` | usuarios de solo lectura ([monitoreo](docs/instalacion/monitoreo.md)) |
| 7 | PC3 | `bash scripts/monitoreo/generar-objetivos.sh` | objetivos de Prometheus desde el `.env` |
| 8 | cualquiera | `cd bd/generador && npm install && npm run generar && npm run generar:mongo` | ~70k en MySQL, ~87k en PostgreSQL, ~250k en MongoDB |
| 9 | cualquiera | `cd simulador && npm install && npm run rampa` | carga de decenas, cientos y miles ([simulador](docs/instalacion/simulador.md)) |

Comprobaciones rápidas: `curl http://PC1:8080/salud` · `http://PC3:9090/targets` · `http://PC3:3000`

## Reglas del repo

- `main` siempre funcionando; cada quien trabaja en su rama (`feature/...`) y se integra con Pull Request.
- Contraseñas y datos sensibles van en `.env` en la raíz (nunca se sube); en el repo solo `.env.example`. El `.env` debe ser idéntico en las 3 PCs y se comparte por fuera del repo.
- El keyfile de MongoDB (`config/mongo/keyfile`) se comparte igual que el `.env`: tampoco se versiona y tiene que ser idéntico en las 3 PCs.
- Todo el proyecto (código, tablas, archivos) en español.
