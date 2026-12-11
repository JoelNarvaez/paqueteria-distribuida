// Generador de documentos de prueba para MongoDB (~250,000 documentos en 5 colecciones).
//
// Los documentos NO se inventan sueltos: se construyen a partir de los envíos que
// ya existen en PostgreSQL y de los catálogos de MySQL (sucursales y direcciones),
// así cada evento de rastreo pertenece a un envío real, con su guía, su sucursal y
// fechas coherentes con el estado del envío. Es el acuerdo con la API descrito en
// docs/instalacion/api.md.
//
// Uso (después de haber corrido el generador de MySQL/PostgreSQL):
//   npm run generar:mongo                    (contra el cluster, con el .env de la raíz)
//   npm run generar:mongo:local              (contra despliegue/local)
//   agregar -- --reiniciar                   para vaciar las colecciones antes
//
// Escribe SIEMPRE por mongos (nunca directo a un nodo del shard): es mongos quien
// sabe en qué shard va cada chunk de eventos_rastreo.

import mysql from 'mysql2/promise';
import pg from 'pg';
import { MongoClient } from 'mongodb';
import { fakerES_MX as faker } from '@faker-js/faker';

// Igual que la API (api/src/bd/postgres.js): BIGINT y NUMERIC como número.
// Sin esto pg los entrega como texto y envio_id quedaría '7412' en Mongo,
// mientras la API lo guarda y lo busca como 7412: no se encontrarían.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

const COLECCIONES = ['eventos_rastreo', 'entregas', 'incidencias', 'notificaciones', 'bitacora_api'];

const CANTIDAD = {
  consultasBitacora: 20000, // GET /api/envios/:id repartidos en el periodo
  diasBitacora: 30,         // la bitácora solo guarda la actividad reciente
  lote: 2000,               // documentos por insertMany
};

faker.seed(2026); // misma semilla que el generador SQL: los datos son reproducibles
const reiniciar = process.argv.includes('--reiniciar');
const env = process.env;
const elegir = arr => arr[faker.number.int(arr.length - 1)];
const HORA_MS = 60 * 60 * 1000;
const DIA_MS = 24 * HORA_MS;

// -----------------------------------------------------------------------------
// Conexiones
// -----------------------------------------------------------------------------
async function conectarMysql() {
  return mysql.createConnection({
    host: env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(env.MYSQL_PUERTO ?? 6446),
    user: 'root',
    password: env.MYSQL_ROOT_PASSWORD,
    database: env.MYSQL_DATABASE,
  });
}

// Mismo criterio que generar.js: se busca el nodo que no está en recuperación.
async function conectarPostgresPrimario() {
  const hosts = (env.POSTGRES_HOSTS ?? `${env.PC2_IP},${env.PC3_IP}`).split(',');
  for (const nodo of hosts) {
    const [host, puerto] = nodo.trim().split(':');
    const cliente = new pg.Client({
      host, port: Number(puerto ?? env.POSTGRES_PUERTO ?? 5432),
      user: 'postgres', password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DB,
    });
    try {
      await cliente.connect();
      const { rows } = await cliente.query('SELECT pg_is_in_recovery() AS standby');
      if (!rows[0].standby) return cliente;
      await cliente.end();
    } catch {
      // nodo caído: se prueba el siguiente
    }
  }
  throw new Error(`Ningún PostgreSQL primario disponible en: ${hosts.join(', ')}`);
}

async function conectarMongo() {
  const hosts = env.MONGO_HOSTS ?? `${env.PC1_IP}:27017,${env.PC2_IP}:27017`;
  const uri = `mongodb://${encodeURIComponent(env.MONGO_ROOT_USER)}:${encodeURIComponent(env.MONGO_ROOT_PASSWORD)}` +
    `@${hosts}/?authSource=admin`;
  const cliente = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await cliente.connect();
  return { cliente, bd: cliente.db(env.MONGO_DATABASE ?? 'paqueteria'), hosts };
}

// -----------------------------------------------------------------------------
// Inserción por lotes: se acumulan documentos y se mandan de CANTIDAD.lote en lote.
// Así no se arma un arreglo de 130,000 documentos en memoria antes de escribir.
// -----------------------------------------------------------------------------
class Lotes {
  constructor(bd) {
    this.bd = bd;
    this.pendientes = new Map(COLECCIONES.map(c => [c, []]));
    this.totales = new Map(COLECCIONES.map(c => [c, 0]));
  }

  async agregar(coleccion, ...documentos) {
    const buffer = this.pendientes.get(coleccion);
    buffer.push(...documentos);
    if (buffer.length >= CANTIDAD.lote) await this.vaciar(coleccion);
  }

  async vaciar(coleccion) {
    const buffer = this.pendientes.get(coleccion);
    if (!buffer.length) return;
    // ordered: false -> si un documento falla, los demás del lote sí se insertan.
    await this.bd.collection(coleccion).insertMany(buffer, { ordered: false });
    this.totales.set(coleccion, this.totales.get(coleccion) + buffer.length);
    buffer.length = 0;
  }

  async vaciarTodo() {
    for (const c of COLECCIONES) await this.vaciar(c);
  }
}

// -----------------------------------------------------------------------------
// Documentos de un envío
// -----------------------------------------------------------------------------
const MOTIVOS_FALLA = ['destinatario_ausente', 'direccion_incorrecta', 'danio', 'extravio'];
const RECIBE = ['Destinatario', 'Vigilancia', 'Recepción', 'Familiar'];

function evento(envio, tipo, fecha, extra = {}) {
  return {
    envio_id: envio.envio_id, guia: envio.guia, tipo, fecha,
    ...extra,
    detalle: extra.detalle ?? {},
  };
}

// Cadena de eventos de rastreo según el estado del envío.
// Un envío entregado pasa por: recolectado -> en_bodega -> en_transito(1-3) ->
// en_reparto -> [intento_fallido] -> entregado.
function eventosDelEnvio(envio, sucursal, destino, ciudadesEnRuta) {
  const creacion = new Date(envio.fecha_creacion);
  const ubicacionSucursal = { ciudad: sucursal.ciudad, estado: sucursal.estado };
  const eventos = [evento(envio, 'recolectado', creacion, {
    sucursal_id: sucursal.sucursal_id,
    ubicacion: ubicacionSucursal,
    detalle: { tipo_servicio: envio.tipo_servicio, recolecto: faker.person.firstName() },
  })];

  if (envio.estado === 'creado' || envio.estado === 'pagado') return eventos;

  let t = creacion.getTime() + faker.number.int({ min: 2, max: 8 }) * HORA_MS;
  eventos.push(evento(envio, 'en_bodega', new Date(t), {
    sucursal_id: sucursal.sucursal_id,
    ubicacion: ubicacionSucursal,
    // Estructura variable: un escaneo en bodega trae andén y báscula.
    detalle: { anden: `A${faker.number.int({ min: 1, max: 12 })}`, bascula_kg: faker.number.float({ min: 0.3, max: 28, fractionDigits: 2 }) },
  }));

  const saltos = faker.number.int({ min: 1, max: 4 }); // 1 a 4 escalas: promedio ~2.5 eventos de tránsito por envío
  for (let i = 0; i < saltos; i++) {
    t += faker.number.int({ min: 6, max: 20 }) * HORA_MS;
    const paso = elegir(ciudadesEnRuta);
    eventos.push(evento(envio, 'en_transito', new Date(t), {
      ubicacion: { ciudad: paso.ciudad, estado: paso.estado },
      detalle: { unidad: `${faker.string.alpha({ length: 3, casing: 'upper' })}-${faker.number.int({ min: 100, max: 999 })}`, km_restantes: faker.number.int({ min: 20, max: 1800 }) },
    }));
  }

  // en_reparto: al día siguiente de la creación, desde la sucursal de destino.
  t = Math.max(t, creacion.getTime() + DIA_MS) + faker.number.int({ min: 1, max: 5 }) * HORA_MS;
  eventos.push(evento(envio, 'en_reparto', new Date(t), {
    ubicacion: { ciudad: destino.ciudad, estado: destino.estado },
    detalle: { repartidor: faker.person.fullName(), paradas_en_ruta: faker.number.int({ min: 5, max: 25 }) },
  }));

  return eventos;
}

function documentosDelEnvio(envio, sucursal, destino, ciudadesEnRuta) {
  const eventos = eventosDelEnvio(envio, sucursal, destino, ciudadesEnRuta);
  const entregas = [], incidencias = [], notificaciones = [];
  const ultima = eventos[eventos.length - 1].fecha.getTime();
  const ubicacionDestino = { ciudad: destino.ciudad, estado: destino.estado };

  // Notificación del pago (todo envío que pasó de "creado" se pagó y facturó).
  if (envio.estado !== 'creado') {
    notificaciones.push({
      cliente_id: envio.cliente_id, envio_id: envio.envio_id, canal: 'email',
      mensaje: `Recibimos tu pago de $${envio.costo} por la guía ${envio.guia}.`,
      leida: faker.number.float() < 0.7, fecha: new Date(new Date(envio.fecha_creacion).getTime() + 10 * 60 * 1000),
    });
  }
  // Aviso de que salió a reparto (solo a una parte de los clientes: canal push).
  if (['en_ruta', 'entregado', 'incidencia'].includes(envio.estado) && faker.number.float() < 0.1) {
    notificaciones.push({
      cliente_id: envio.cliente_id, envio_id: envio.envio_id, canal: 'push',
      mensaje: `Tu envío ${envio.guia} va en camino hoy.`, leida: faker.number.float() < 0.5, fecha: new Date(ultima),
    });
  }

  if (envio.estado === 'entregado') {
    // 5% de los entregados tuvieron antes un intento fallido: deja un evento y
    // una incidencia ya cerrada (así la colección tiene casos resueltos y abiertos).
    if (faker.number.float() < 0.05) {
      const motivo = elegir(['destinatario_ausente', 'direccion_incorrecta']);
      const fallo = new Date(ultima + faker.number.int({ min: 1, max: 6 }) * HORA_MS);
      eventos.push(evento(envio, 'intento_fallido', fallo, {
        ubicacion: ubicacionDestino, detalle: { motivo, intento: 1 },
      }));
      const cierre = new Date(fallo.getTime() + DIA_MS);
      incidencias.push({
        envio_id: envio.envio_id, guia: envio.guia, tipo: motivo, estado: 'cerrada', fecha: fallo,
        seguimiento: [
          { fecha: fallo, nota: 'Primer intento de entrega sin éxito' },
          { fecha: cierre, nota: 'Reprogramado y entregado al día siguiente' },
        ],
      });
    }
    const fechaEntrega = new Date(eventos[eventos.length - 1].fecha.getTime() + faker.number.int({ min: 2, max: 26 }) * HORA_MS);
    const recibio = `${elegir(RECIBE)}: ${faker.person.fullName()}`;
    eventos.push(evento(envio, 'entregado', fechaEntrega, {
      ubicacion: ubicacionDestino, detalle: { recibio },
    }));
    entregas.push({
      envio_id: envio.envio_id, guia: envio.guia, recibio,
      firma: faker.number.float() < 0.8 ? `firma_${envio.envio_id}.png` : null,
      foto_url: faker.number.float() < 0.6 ? `https://evidencias.paqueteria.local/${envio.guia}.jpg` : null,
      ubicacion: { lat: faker.location.latitude({ min: 15, max: 32 }), lng: faker.location.longitude({ min: -117, max: -87 }) },
      fecha: fechaEntrega,
    });
    notificaciones.push({
      cliente_id: envio.cliente_id, envio_id: envio.envio_id, canal: 'sms',
      mensaje: `Tu envío ${envio.guia} fue entregado a ${recibio}.`,
      leida: faker.number.float() < 0.6, fecha: fechaEntrega,
    });
  }

  if (envio.estado === 'incidencia') {
    const motivo = elegir(MOTIVOS_FALLA);
    const fechaFalla = new Date(ultima + faker.number.int({ min: 1, max: 8 }) * HORA_MS);
    eventos.push(evento(envio, 'intento_fallido', fechaFalla, {
      ubicacion: ubicacionDestino, detalle: { motivo, intento: faker.number.int({ min: 1, max: 3 }) },
    }));
    const abierta = faker.number.float() < 0.6;
    incidencias.push({
      envio_id: envio.envio_id, guia: envio.guia, tipo: motivo,
      estado: abierta ? 'abierta' : 'en_proceso', fecha: fechaFalla,
      seguimiento: [
        { fecha: fechaFalla, nota: 'Incidencia registrada por el repartidor' },
        ...(abierta ? [] : [{ fecha: new Date(fechaFalla.getTime() + 4 * HORA_MS), nota: 'En contacto con el cliente para reprogramar' }]),
      ],
    });
    notificaciones.push({
      cliente_id: envio.cliente_id, envio_id: envio.envio_id, canal: 'sms',
      mensaje: `No pudimos entregar tu envío ${envio.guia} (${motivo}). Te contactaremos.`,
      leida: faker.number.float() < 0.4, fecha: fechaFalla,
    });
  }

  return { eventos, entregas, incidencias, notificaciones };
}

// -----------------------------------------------------------------------------
// Bitácora de la API
// -----------------------------------------------------------------------------
// Registra la actividad RECIENTE (últimos CANTIDAD.diasBitacora días): las
// operaciones de los envíos de ese periodo más las consultas de rastreo.
// Incluye errores a propósito (503 de un gestor caído, 409 de estado no válido):
// es la evidencia que se revisa en las pruebas de fallas.
const SERVICIOS_ENVIO = [
  ['POST /api/cotizaciones', 201], ['POST /api/envios', 201], ['POST /api/envios/:id/pago', 201],
  ['POST /api/rutas', 201], ['POST /api/envios/:id/eventos', 201], ['POST /api/envios/:id/entrega', 200],
];

function bitacoraDelEnvio(envio, instancias) {
  const base = new Date(envio.fecha_creacion).getTime();
  return SERVICIOS_ENVIO.map(([servicio, codigoOk], i) => {
    const falla = faker.number.float() < 0.03;
    const codigo = falla ? elegir([503, 409, 422]) : codigoOk;
    return {
      fecha: new Date(base + i * faker.number.int({ min: 1, max: 90 }) * 60 * 1000),
      instancia: elegir(instancias), servicio, codigo,
      resultado: codigo < 400 ? 'ok' : 'error',
      duracion_ms: faker.number.float({ min: 4, max: falla ? 3200 : 450, fractionDigits: 2 }),
      error: codigo < 400 ? null : elegir([
        'connect ECONNREFUSED: un gestor no responde',
        'El envío ya está pagado',
        'No hay tarifa para ese peso',
      ]),
    };
  });
}

// -----------------------------------------------------------------------------
// Principal
// -----------------------------------------------------------------------------
async function main() {
  const my = await conectarMysql();
  const pgc = await conectarPostgresPrimario();
  const { cliente: mongoCliente, bd, hosts } = await conectarMongo();
  console.log(`MySQL: ${my.config.host}:${my.config.port} · Postgres primario: ${pgc.host} · mongos: ${hosts}`);

  // Las colecciones y el sharding los crea scripts/mongo/iniciar-cluster.sh.
  const existentes = (await bd.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name);
  const faltantes = COLECCIONES.filter(c => !existentes.includes(c));
  if (faltantes.length) {
    throw new Error(`Faltan colecciones (${faltantes.join(', ')}). Corre primero scripts/mongo/iniciar-cluster.sh`);
  }

  if (reiniciar) {
    console.log('Vaciando colecciones...');
    // deleteMany y NO drop: borrar la colección eliminaría también el sharding y los índices.
    for (const c of COLECCIONES) await bd.collection(c).deleteMany({});
  }
  const yaHay = await bd.collection('eventos_rastreo').estimatedDocumentCount();
  if (yaHay > 0) throw new Error(`eventos_rastreo ya tiene ~${yaHay} documentos. Corre con --reiniciar para vaciar.`);

  // Catálogos de MySQL: sucursal que recolecta y ciudad de cada dirección.
  const [sucursales] = await my.query('SELECT sucursal_id, ciudad, estado, region FROM sucursales');
  const [direcciones] = await my.query('SELECT direccion_id, ciudad, estado, region FROM direcciones');
  if (!sucursales.length || !direcciones.length) {
    throw new Error('MySQL no tiene sucursales ni direcciones. Corre primero: npm run generar');
  }
  const sucursalPorId = new Map(sucursales.map(s => [s.sucursal_id, s]));
  const direccionPorId = new Map(direcciones.map(d => [d.direccion_id, d]));
  // Ciudades por región, para los eventos "en_transito" del camino.
  const ciudadesPorRegion = new Map();
  for (const d of direcciones) {
    if (!ciudadesPorRegion.has(d.region)) ciudadesPorRegion.set(d.region, []);
    const lista = ciudadesPorRegion.get(d.region);
    if (lista.length < 60) lista.push({ ciudad: d.ciudad, estado: d.estado });
  }

  const { rows: envios } = await pgc.query(
    `SELECT envio_id, guia, cliente_id, dir_destino_id, sucursal_origen_id, region,
            tipo_servicio, estado, costo, fecha_creacion
     FROM envios ORDER BY envio_id`);
  if (!envios.length) throw new Error('PostgreSQL no tiene envíos. Corre primero: npm run generar');
  console.log(`Generando documentos para ${envios.length} envíos...`);

  const instancias = ['pc1', 'pc2'];
  const lotes = new Lotes(bd);
  const corteBitacora = Date.now() - CANTIDAD.diasBitacora * DIA_MS;
  const enBitacora = [];

  for (const envio of envios) {
    const sucursal = sucursalPorId.get(envio.sucursal_origen_id) ?? elegir(sucursales);
    const destino = direccionPorId.get(envio.dir_destino_id) ?? elegir(direcciones);
    const ciudadesEnRuta = ciudadesPorRegion.get(destino.region) ?? [{ ciudad: destino.ciudad, estado: destino.estado }];
    envio.costo = Number(envio.costo);

    const docs = documentosDelEnvio(envio, sucursal, destino, ciudadesEnRuta);
    await lotes.agregar('eventos_rastreo', ...docs.eventos);
    if (docs.entregas.length) await lotes.agregar('entregas', ...docs.entregas);
    if (docs.incidencias.length) await lotes.agregar('incidencias', ...docs.incidencias);
    if (docs.notificaciones.length) await lotes.agregar('notificaciones', ...docs.notificaciones);

    if (new Date(envio.fecha_creacion).getTime() >= corteBitacora) {
      enBitacora.push(envio);
      await lotes.agregar('bitacora_api', ...bitacoraDelEnvio(envio, instancias));
    }
  }

  // Consultas de rastreo (GET /api/envios/:id) repartidas en el periodo.
  const consultables = enBitacora.length ? enBitacora : envios.slice(-2000);
  for (let i = 0; i < CANTIDAD.consultasBitacora; i++) {
    const envio = elegir(consultables);
    const falla = faker.number.float() < 0.02;
    await lotes.agregar('bitacora_api', {
      fecha: new Date(corteBitacora + faker.number.float() * CANTIDAD.diasBitacora * DIA_MS),
      instancia: elegir(instancias), servicio: 'GET /api/envios/:id',
      codigo: falla ? 503 : 200, resultado: falla ? 'error' : 'ok',
      duracion_ms: faker.number.float({ min: 3, max: falla ? 5200 : 320, fractionDigits: 2 }),
      error: falla ? 'connect ETIMEDOUT: un gestor no responde' : null,
      envio_id: envio.envio_id,
    });
  }

  await lotes.vaciarTodo();

  console.log('\nDocumentos insertados:');
  let total = 0;
  for (const c of COLECCIONES) {
    const n = lotes.totales.get(c);
    total += n;
    console.log(`  ${c.padEnd(16)} ${n.toLocaleString('es-MX')}`);
  }
  console.log(`  ${'TOTAL'.padEnd(16)} ${total.toLocaleString('es-MX')}`);

  // Reparto de chunks de la colección shardeada (evidencia de que el sharding opera).
  try {
    const estado = await bd.admin().command({ collStats: 'eventos_rastreo' }).catch(() => null);
    if (estado?.shards) {
      console.log('\nDocumentos por shard en eventos_rastreo:');
      for (const [shard, datos] of Object.entries(estado.shards)) {
        console.log(`  ${shard}: ${datos.count?.toLocaleString('es-MX')}`);
      }
    }
  } catch { /* informativo */ }

  await my.end();
  await pgc.end();
  await mongoCliente.close();
}

// Solo corre si se ejecuta directamente (así las funciones se pueden importar
// desde una prueba o desde el simulador sin conectarse a nada).
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}

export { documentosDelEnvio, bitacoraDelEnvio, eventosDelEnvio, CANTIDAD, COLECCIONES };
