# API y datos de prueba

Responsable: Joel. **Node.js 22** + Express 5, `mysql2`, `pg` y el driver oficial de `mongodb`.

## Estructura

```
api/src/
  servidor.js        Rutas HTTP, bitácora en Mongo, /salud y manejo de errores
  config.js          Variables del .env
  util.js            Errores HTTP, reintentos, validación
  bd/mysql.js        Pool hacia MySQL Router (127.0.0.1:6446)
  bd/postgres.js     Busca al primario de Postgres y se cambia solo en un failover
  bd/mongo.js        Cliente hacia los mongos de PC1 y PC2
  negocio/           Un archivo por paso del proceso de negocio
bd/generador/        Genera ~70k registros en MySQL y ~87k en Postgres
```

## Endpoints (proceso de negocio)

| Paso | Método y ruta | Gestores |
|---|---|---|
| 1 | `POST /api/cotizaciones` | MySQL |
| 2 | `POST /api/envios` | MySQL → Postgres → Mongo |
| 3 | `POST /api/envios/:id/pago` | Postgres → MySQL → Mongo |
| 4 | `POST /api/rutas` | MySQL → Postgres → Mongo |
| 5 | `POST /api/envios/:id/eventos` | Postgres (lectura) → Mongo |
| 6 | `POST /api/envios/:id/entrega` | Postgres → Mongo |
| — | `GET /api/envios/:id` | Los tres (vista completa del envío) |
| — | `GET /salud` | Los tres: a qué nodo está conectada la API |
| — | `GET /metricas` | Ninguno: métricas de la propia API para Prometheus ([monitoreo.md](monitoreo.md#métricas-de-la-api)) |

Ejemplo de cuerpo para los pasos 1 y 2:

```json
{
  "cliente_id": 1, "dir_origen_id": 1, "dir_destino_id": 2, "tipo_servicio": "express",
  "paquetes": [{ "peso_kg": 3.5, "largo_cm": 40, "ancho_cm": 30, "alto_cm": 20, "descripcion": "Libros" }]
}
```

Otros cuerpos: pago `{"metodo": "tarjeta"}`, ruta `{"sucursal_id": 10, "max_envios": 20}`, evento `{"tipo": "en_transito", "ciudad": "León", "detalle": {...}}`, entrega `{"recibio": "Juan Pérez", "lat": 21.1, "lng": -101.6}` o `{"exitosa": false, "motivo": "destinatario_ausente"}`.

Códigos de respuesta: `400` datos inválidos · `404` no existe · `409` estado no permite la operación · `422` regla de negocio · `503` un gestor no responde.

## Punto crítico: pago (Postgres) + factura (MySQL)

No hay una transacción que abarque dos gestores, así que se usa una **compensación** (patrón *saga*), en `api/src/negocio/pagos.js`:

1. Postgres: se registra el pago y el envío pasa a `pagado`, en una transacción.
2. MySQL: se genera la factura con **3 intentos** (esperas de 1 s y 2 s), por si el cluster está cambiando de primario. La factura es idempotente (`UNIQUE envio_id`), así que un reintento nunca la duplica.
3. Si MySQL sigue sin responder: el pago se marca `revertido` y el envío vuelve a `creado`. La API responde 503 y el cliente puede volver a pagar después.

Probado: con MySQL detenido, la API reintentó durante unos 3 s, revirtió el pago y respondió 503. Con MySQL de vuelta, el mismo envío se pagó y facturó normal.

Las escrituras en MongoDB van **después** de confirmar la parte SQL. Si Mongo falla, la operación no se revierte: se reporta en `advertencias` en la respuesta.

## Colecciones de MongoDB que escribe la API (acuerdo con Mariel)

`envio_id` y `cliente_id` siempre como número (`envio_id` es la shard key de `eventos_rastreo`).

| Colección | Campos |
|---|---|
| `eventos_rastreo` | `envio_id, guia, tipo, fecha, sucursal_id?, ubicacion{ciudad, estado} o {lat, lng}, detalle{...}` — tipos: `recolectado, en_bodega, en_transito, en_reparto, intento_fallido, entregado` |
| `notificaciones` | `cliente_id, envio_id, canal (email/sms/push), mensaje, leida, fecha` |
| `entregas` | `envio_id, guia, recibio, firma, foto_url, ubicacion{lat, lng}, ruta_id, fecha` |
| `incidencias` | `envio_id, guia, tipo (destinatario_ausente/direccion_incorrecta/danio/extravio), estado, fecha, seguimiento[{fecha, nota}]` |
| `bitacora_api` | `fecha, instancia, servicio, codigo, resultado (ok/error), duracion_ms, error` |

Para que los documentos históricos de Mongo sean coherentes, el generador de Mariel debe leer los envíos de Postgres (`envio_id`, `guia`, `estado`, `fecha_creacion`) y crear sus eventos a partir de ellos.
**Hecho:** `bd/generador/mongo.js` (`npm run generar:mongo`), ver [mongodb.md](mongodb.md).

La API se conecta a Mongo con `MONGO_APP_USER` (`readWrite` solo en `paqueteria`) y, si esa variable no está definida, con el administrador. El usuario lo crea `scripts/mongo/iniciar-cluster.sh`.

## Datos de prueba

Con las bases ya replicando, desde PC1 o PC2 (necesita Node 22, o correrlo desde cualquier equipo con acceso a la red):

```bash
cd bd/generador
npm install
npm run generar                  # usa el .env de la raíz
npm run generar -- --reiniciar   # vacía las tablas antes
```

Escribe en el primario de cada gestor: MySQL por el Router (6446) y en Postgres busca el nodo primario. La replicación copia el resto. Usa semilla fija, así que siempre genera los mismos datos. Resultado: MySQL **70,724** registros y PostgreSQL **~87,000**. Si no se define `MYSQL_HOST`/`MYSQL_PUERTO`, usa `127.0.0.1:6446` (el Router de la misma PC).

## Despliegue en PC1 y PC2

Va en el `docker-compose.yml` de cada PC (servicio `api`, se construye desde `api/Dockerfile`) y escucha en el puerto `API_PUERTO` (8080).

## Desarrollo en Windows (sin las 3 PCs)

`despliegue/local/` levanta un nodo de cada motor en Docker Desktop, sin replicación:

```bash
cd despliegue/local
docker compose --env-file ../../.env up -d
cd ../../bd/generador && npm install && npm run generar:local
cd ../../api && npm install && npm run dev      # http://localhost:8080
```

`despliegue/local/local.env` cambia solo las direcciones (puertos 3310, 5433, 27018). Las contraseñas siguen saliendo del `.env`.
