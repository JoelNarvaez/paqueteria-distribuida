# Instalación — Simulador de transacciones

Responsable: Mariel. **Node.js 22**, sin dependencias para las peticiones (usa el `fetch` que ya trae Node); solo `mysql2` para leer el catálogo al arrancar.

## Qué hace

Genera operaciones del proceso de negocio **contra la API**, sin que nadie teclee nada, en volúmenes de decenas, cientos y miles, y mide cuántas se logran por segundo, cuánto tardan y cuántas fallan.

Las bases no se tocan directo: todo entra por HTTP, igual que lo haría una aplicación real. La única excepción es una lectura al arrancar para saber qué clientes, direcciones y sucursales existen.

## Escenarios

Cada operación elige un escenario al azar, con estos pesos (imitan un día normal: muchas altas y consultas, pocas rutas, porque una ruta mueve varios envíos de golpe):

| Escenario | Peso | Qué llama | Gestores que toca |
|---|---|---|---|
| `nuevoEnvio` | 45 % | `POST /api/cotizaciones` → `POST /api/envios` → `POST /api/envios/:id/pago` | MySQL (cliente, direcciones, tarifas, datos fiscales, factura), PostgreSQL (envío, paquetes, pago), MongoDB (evento, notificación, bitácora) |
| `rastreo` | 25 % | `POST /api/envios/:id/eventos` | PostgreSQL (lectura) + MongoDB |
| `consulta` | 20 % | `GET /api/envios/:id` | los tres a la vez |
| `reparto` | 10 % | `POST /api/rutas` → `POST /api/envios/:id/entrega` por cada envío de la ruta | MySQL (sucursal, vehículo, repartidor), PostgreSQL (ruta, asignaciones, envío), MongoDB (entrega o incidencia, evento, notificación) |

Entre los cuatro quedan cubiertas **las 8 tablas de MySQL, las 5 de PostgreSQL y las 5 colecciones de MongoDB**, que es el requisito de "un proceso de negocio completo que involucre todas las tablas y colecciones".

Detalles de comportamiento que importan para que los números signifiquen algo:

- Un envío se "recuerda" solo cuando quedó **pagado**, porque la API no acepta eventos de tránsito en un envío que sigue en `creado` (responde 409).
- Cuando un envío se entrega, se saca de la lista: ya terminó su ciclo.
- El 10 % de las entregas se registra como **fallida**, con su motivo, para que se generen incidencias.
- Un 409 esperado (una sucursal sin envíos por repartir, o un envío que otro trabajador ya entregó) **no se cuenta como falla**; sí se cuenta en el conteo por código HTTP.
- Si la API responde 503 porque un gestor se cayó, el simulador lo cuenta y **sigue corriendo**: ese es justo el momento interesante de las pruebas de fallas.
- Si la API de PC1 deja de responder (se tumbó la PC), el simulador **cambia solo a la de PC2** y lo avisa en pantalla (`⚠ ... no responde, se cambia a ...`). Si la conexión fue rechazada, repite la petición en PC2. Si se agotó el tiempo, no la repite (un pago o un envío pudo haberse guardado y se duplicaría); solo las siguientes van a PC2.

## Uso

```bash
cd simulador
npm install

npm run rampa                                    # decenas -> cientos -> miles
npm run simular -- --operaciones=500 --concurrencia=10
npm run demo                                     # 10 min de carga constante (pruebas de fallas)
npm run simular -- --escenario=nuevoEnvio --operaciones=100
npm run simular:local                            # contra la API de despliegue/local
```

La rampa corre tres etapas, una tras otra, y compara los resultados:

| Etapa | Operaciones | Concurrencia |
|---|---|---|
| decenas | 50 | 2 |
| cientos | 500 | 10 |
| miles | 3,000 | 30 |

### Opciones

| Opción | Para qué |
|---|---|
| `--api=URL[,URL]` | a qué API(s) pegarle, separadas por coma (por omisión, PC1 y luego PC2 según el `.env`) |
| `--operaciones=N` | cuántas operaciones correr |
| `--concurrencia=N` | cuántos clientes simultáneos |
| `--duracion=S` | correr S segundos en vez de un número fijo de operaciones |
| `--escenario=nombre` | `nuevoEnvio`, `rastreo`, `consulta` o `reparto` (por omisión, mixto) |
| `--rampa` | las tres etapas de la rampa |
| `--sin-bd` | no leer el catálogo de MySQL (usa los IDs que genera el generador) |
| `--timeout=ms` | tiempo máximo por petición (15,000 por omisión) |

Una operación de negocio son **varias llamadas HTTP** (`nuevoEnvio` son tres), así que el reporte distingue *operaciones por segundo* de *llamadas HTTP por segundo*.

## Qué mide

Al terminar cada etapa imprime, y guarda en `simulador/salida/reporte-FECHA.json`:

- operaciones y llamadas HTTP, totales y por segundo;
- latencia p50, p95, p99 y máxima, global y por operación;
- errores: cuántos, en qué porcentaje, por código HTTP y los mensajes más frecuentes;
- resultado por escenario (cuántas salieron bien y cuántas fallaron).

Ejemplo de una corrida (los valores reales dependen del hardware; estos son de una prueba contra una API simulada en una sola máquina):

```
▶ Etapa miles: 3000 operaciones con concurrencia 30
  Etapa miles: 3000 operaciones en 6.26 s (479.28 op/s · 1111.62 llamadas HTTP/s)
  Latencia: p50 26.4 ms · p95 44.5 ms · p99 49.5 ms · máx 66.1 ms
  Errores: 333 de 6958 llamadas (4.79 %) · códigos: 200=3110 201=3515 409=112 503=221
```

El reporte JSON es parte del entregable: conviene guardar el de la corrida que se muestre en la demo.

## Cómo se combina con el monitoreo

El simulador y Grafana miden lo mismo desde los dos extremos y los números deben parecerse:

| Dónde | Qué se ve |
|---|---|
| Simulador | lo que vivió el cliente: operaciones por segundo, latencia y errores |
| Grafana (tablero 02) | lo que vivió el servidor: `api_peticiones_total`, latencia p95, errores por código |
| Grafana (tablero 01) | lo que le costó al equipo: CPU, RAM y red de cada PC |

Si el simulador reporta 503 y Grafana muestra un gestor caído a la misma hora, ahí está la evidencia completa de la prueba de falla.

## Antes de la demo

1. Que las bases tengan los datos de prueba cargados (si no, las cotizaciones fallan con 404/422).
2. `npm run rampa` una vez, con todo sano, para tener los números de referencia.
3. En la demo: `npm run demo` (carga constante) y, con eso corriendo, hacer las pruebas de fallas mientras se ve Grafana.

## Problemas conocidos

| Síntoma | Causa y solución |
|---|---|
| `La API no responde` | la API no está levantada o la IP del `--api` está mal; probar `curl http://IP:8080/salud` |
| Muchos 404 o 422 en las cotizaciones | no se cargaron los datos de prueba, o el catálogo no coincide: correr el generador (`bd/generador`) |
| `no se pudo leer el catálogo de MySQL` | el Router no está arriba o el usuario de la app no tiene permisos; el simulador sigue con los IDs por omisión |
| Todos los `reparto` dan 409 | no hay envíos pagados por repartir todavía: correr primero algunas operaciones de `nuevoEnvio` |
| La latencia se dispara a varios segundos | normal durante un failover (la API reintenta); si no hay failover, revisar CPU y RAM en el tablero 01 |
