// API de la paquetería: coordina MySQL, PostgreSQL y MongoDB.
// Las bases no se hablan entre sí; toda operación que cruza gestores pasa por aquí.
import express from 'express';
import { config } from './config.js';
import { consultaMysql } from './bd/mysql.js';
import { consultaPg, hostPrimario } from './bd/postgres.js';
import { mongo, coleccion } from './bd/mongo.js';
import { cotizar } from './negocio/cotizar.js';
import { crearEnvio, consultarEnvio } from './negocio/envios.js';
import { pagarEnvio } from './negocio/pagos.js';
import { asignarRuta } from './negocio/rutas.js';
import { registrarEvento } from './negocio/rastreo.js';
import { entregarEnvio } from './negocio/entregas.js';
import { observarPeticion, textoMetricas, tipoMetricas } from './metricas.js';

const app = express();
app.use(express.json());

// --- Bitácora y métricas: cada petición queda registrada --------------------
// En Mongo (bitacora_api) es la evidencia de las pruebas de fallas: qué falló,
// cuándo y cuándo se recuperó. En /metricas es lo que grafica Prometheus
// (transacciones por segundo, latencia y errores).
app.use((req, res, next) => {
  const inicio = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/salud' || req.path === '/metricas') return;
    const servicio = `${req.method} ${req.route ? req.baseUrl + req.route.path : req.path}`;
    const duracionMs = Number(process.hrtime.bigint() - inicio) / 1e6;

    observarPeticion({ servicio, codigo: res.statusCode, duracionMs });

    coleccion('bitacora_api').insertOne({
      fecha: new Date(),
      instancia: config.instancia,
      servicio,
      codigo: res.statusCode,
      resultado: res.statusCode < 400 ? 'ok' : 'error',
      duracion_ms: duracionMs,
      error: res.locals.error ?? null,
    }).catch(() => {}); // si Mongo está caído, la bitácora no debe tumbar la petición
  });
  next();
});

// --- Proceso de negocio ------------------------------------------------------
const r = express.Router();
r.post('/cotizaciones', async (req, res) => {
  const { solicitud, ...cotizacion } = await cotizar(req.body);
  res.json(cotizacion);
});
r.post('/envios', async (req, res) => res.status(201).json(await crearEnvio(req.body)));
r.get('/envios/:id', async (req, res) => res.json(await consultarEnvio(req.params.id)));
r.post('/envios/:id/pago', async (req, res) => res.status(201).json(await pagarEnvio(req.params.id, req.body)));
r.post('/rutas', async (req, res) => res.status(201).json(await asignarRuta(req.body)));
r.post('/envios/:id/eventos', async (req, res) => res.status(201).json(await registrarEvento(req.params.id, req.body)));
r.post('/envios/:id/entrega', async (req, res) => res.json(await entregarEnvio(req.params.id, req.body)));
app.use('/api', r);

// --- Salud: a qué nodo de cada gestor está conectada la API ------------------
app.get('/salud', async (req, res) => {
  const [my, pg, mg] = await Promise.allSettled([
    consultaMysql('SELECT @@hostname AS nodo, @@report_host AS ip'),
    consultaPg('SELECT pg_is_in_recovery() AS standby'),
    mongo.command({ ping: 1 }),
  ]);
  const estado = (resultado, detalle) =>
    resultado.status === 'fulfilled' ? { ok: true, ...detalle(resultado.value) } : { ok: false, error: resultado.reason.message };
  const cuerpo = {
    instancia: config.instancia,
    mysql: estado(my, f => ({ primario: f[0].ip ?? f[0].nodo })),
    postgres: estado(pg, () => ({ primario: hostPrimario })),
    mongo: estado(mg, () => ({})),
  };
  const todoBien = cuerpo.mysql.ok && cuerpo.postgres.ok && cuerpo.mongo.ok;
  res.status(todoBien ? 200 : 503).json(cuerpo);
});

// --- Métricas para Prometheus ------------------------------------------------
// Lo consulta el Prometheus de PC3 cada 15 s (job "api").
app.get('/metricas', async (req, res) => {
  res.set('Content-Type', tipoMetricas);
  res.send(await textoMetricas());
});

// --- Errores -----------------------------------------------------------------
// Errores de conexión (ECONNREFUSED, ETIMEDOUT, PROTOCOL_CONNECTION_LOST...): un gestor no responde.
const esCaidaDeGestor = err => /^(E[A-Z]+|PROTOCOL_\w+)$/.test(err.code ?? '') || err.message.startsWith('No hay PostgreSQL');

app.use((err, req, res, next) => {
  const status = err.status ?? (err.type === 'entity.parse.failed' ? 400 : esCaidaDeGestor(err) ? 503 : 500);
  res.locals.error = err.message;
  if (status >= 500) console.error(`[${req.method} ${req.path}]`, err.message);
  res.status(status).json({ error: err.message });
});

app.listen(config.puerto, () => {
  console.log(`API escuchando en el puerto ${config.puerto} (${config.instancia})`);
});
