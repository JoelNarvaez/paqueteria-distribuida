// Métricas de la API para Prometheus (parte de monitoreo: Mariel).
//
// Prometheus necesita que cada servicio publique sus números en un endpoint de
// texto; aquí se exponen en GET /metricas. Los exporters miden las bases de
// datos y el equipo, pero las "transacciones por segundo" y la "latencia" del
// proceso de negocio solo las sabe la API, así que salen de aquí.
//
// Métricas publicadas:
//   api_peticiones_total{servicio,codigo,resultado}      contador de operaciones
//   api_peticiones_duracion_segundos{servicio,resultado} histograma de latencia
//   + las de Node (CPU, memoria, event loop) con el prefijo api_proceso_
//
// La etiqueta "servicio" usa el patrón de la ruta (POST /api/envios/:id/pago),
// nunca el id real: si no, habría una serie por envío y Prometheus se llenaría.
import { collectDefaultMetrics, Counter, Histogram, Registry } from '@prometheus-io/client';
import { config } from './config.js';

export const registro = new Registry();

// instancia = hostname: distingue en los tableros si respondió la API de PC1 o la de PC2.
registro.setDefaultLabels({ instancia: config.instancia });
collectDefaultMetrics({ register: registro, prefix: 'api_proceso_' });

const peticiones = new Counter({
  name: 'api_peticiones_total',
  help: 'Operaciones atendidas por la API, por paso del proceso de negocio y código HTTP',
  labelNames: ['servicio', 'codigo', 'resultado'],
  registers: [registro],
});

const duracion = new Histogram({
  name: 'api_peticiones_duracion_segundos',
  help: 'Duración de cada operación de la API',
  labelNames: ['servicio', 'resultado'],
  // Los cortes llegan hasta 10 s a propósito: durante un failover la API
  // reintenta y hay peticiones de varios segundos que hay que poder ver.
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registro],
});

export function observarPeticion({ servicio, codigo, duracionMs }) {
  const resultado = codigo < 400 ? 'ok' : 'error';
  peticiones.inc({ servicio, codigo, resultado });
  duracion.observe({ servicio, resultado }, duracionMs / 1000);
}

export const textoMetricas = () => registro.metrics();
export const tipoMetricas = registro.contentType;
