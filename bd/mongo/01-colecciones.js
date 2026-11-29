// Colecciones, índices y sharding de MongoDB.
//
// Se ejecuta UNA vez, contra un mongos y ya autenticado; lo llama
// scripts/mongo/iniciar-cluster.sh. Es idempotente: se puede volver a correr.
//
//   mongosh "mongodb://admin:clave@IP_PC1:27017/?authSource=admin" bd/mongo/01-colecciones.js
//
// Las 5 colecciones guardan los eventos y los datos de estructura variable del
// sistema (ver docs/modelo-datos.md). Los campos son el acuerdo con la API
// (docs/instalacion/api.md): envio_id y cliente_id SIEMPRE numéricos, porque
// envio_id es la shard key de eventos_rastreo.

const BASE = process.env.MONGO_DATABASE || 'paqueteria';
const COLECCION_SHARDEADA = 'eventos_rastreo';

const bd = db.getSiblingDB(BASE);

// -----------------------------------------------------------------------------
// Validadores
// -----------------------------------------------------------------------------
// validationAction: 'warn' a propósito: si un documento no cumple, Mongo lo
// ACEPTA y deja una advertencia en su log, en vez de rechazar la escritura.
// Así un cambio de la API nunca tumba una operación del negocio en la demo,
// pero sí queda registro de que algo llegó con otra forma.
const colecciones = [
  {
    nombre: 'eventos_rastreo',
    requeridos: ['envio_id', 'tipo', 'fecha'],
    propiedades: {
      envio_id: { bsonType: ['int', 'long', 'double'], description: 'ID del envío en PostgreSQL (shard key)' },
      tipo: { enum: ['recolectado', 'en_bodega', 'en_transito', 'en_reparto', 'intento_fallido', 'entregado'] },
      fecha: { bsonType: 'date' },
    },
    indices: [
      { clave: { envio_id: 1, fecha: 1 }, opciones: { name: 'idx_envio_fecha' } },   // historial de un envío
      { clave: { tipo: 1, fecha: -1 }, opciones: { name: 'idx_tipo_fecha' } },       // eventos por tipo en el tiempo
      { clave: { 'ubicacion.estado': 1, fecha: -1 }, opciones: { name: 'idx_estado_fecha' } },
    ],
  },
  {
    nombre: 'entregas',
    requeridos: ['envio_id', 'fecha'],
    propiedades: {
      envio_id: { bsonType: ['int', 'long', 'double'] },
      recibio: { bsonType: 'string' },
      fecha: { bsonType: 'date' },
    },
    indices: [
      { clave: { envio_id: 1 }, opciones: { name: 'idx_envio' } },
      { clave: { fecha: -1 }, opciones: { name: 'idx_fecha' } },
    ],
  },
  {
    nombre: 'incidencias',
    requeridos: ['envio_id', 'tipo', 'estado', 'fecha'],
    propiedades: {
      envio_id: { bsonType: ['int', 'long', 'double'] },
      tipo: { enum: ['destinatario_ausente', 'direccion_incorrecta', 'danio', 'extravio'] },
      estado: { enum: ['abierta', 'en_proceso', 'cerrada'] },
      fecha: { bsonType: 'date' },
    },
    indices: [
      { clave: { envio_id: 1 }, opciones: { name: 'idx_envio' } },
      { clave: { estado: 1, fecha: -1 }, opciones: { name: 'idx_estado_fecha' } },
      { clave: { tipo: 1 }, opciones: { name: 'idx_tipo' } },
    ],
  },
  {
    nombre: 'notificaciones',
    requeridos: ['cliente_id', 'canal', 'mensaje', 'fecha'],
    propiedades: {
      cliente_id: { bsonType: ['int', 'long', 'double'] },
      canal: { enum: ['email', 'sms', 'push'] },
      leida: { bsonType: 'bool' },
      fecha: { bsonType: 'date' },
    },
    indices: [
      { clave: { cliente_id: 1, fecha: -1 }, opciones: { name: 'idx_cliente_fecha' } },
      { clave: { envio_id: 1 }, opciones: { name: 'idx_envio' } },
      { clave: { leida: 1, fecha: -1 }, opciones: { name: 'idx_leida_fecha' } },
    ],
  },
  {
    nombre: 'bitacora_api',
    requeridos: ['fecha', 'servicio', 'resultado'],
    propiedades: {
      fecha: { bsonType: 'date' },
      servicio: { bsonType: 'string' },
      resultado: { enum: ['ok', 'error'] },
      duracion_ms: { bsonType: ['double', 'int', 'long'] },
    },
    indices: [
      { clave: { fecha: -1 }, opciones: { name: 'idx_fecha' } },
      { clave: { resultado: 1, fecha: -1 }, opciones: { name: 'idx_resultado_fecha' } },
      { clave: { servicio: 1, fecha: -1 }, opciones: { name: 'idx_servicio_fecha' } },
      { clave: { instancia: 1, fecha: -1 }, opciones: { name: 'idx_instancia_fecha' } },
    ],
  },
];

// -----------------------------------------------------------------------------
// Crear o actualizar cada colección con su validador y sus índices
// -----------------------------------------------------------------------------
const existentes = bd.getCollectionNames();

for (const c of colecciones) {
  const validador = {
    validator: { $jsonSchema: { bsonType: 'object', required: c.requeridos, properties: c.propiedades } },
    validationAction: 'warn',
  };

  if (existentes.includes(c.nombre)) {
    bd.runCommand({ collMod: c.nombre, ...validador });
    print(`= ${c.nombre}: ya existía, validador actualizado`);
  } else {
    bd.createCollection(c.nombre, validador);
    print(`+ ${c.nombre}: creada`);
  }

  for (const i of c.indices) {
    bd[c.nombre].createIndex(i.clave, i.opciones);
  }
  print(`  índices: ${bd[c.nombre].getIndexes().map(i => i.name).join(', ')}`);
}

// -----------------------------------------------------------------------------
// Sharding de eventos_rastreo
// -----------------------------------------------------------------------------
// Shard key: envio_id HASHEADO (docs/decisiones.md).
// - Hasheado reparte los eventos de forma pareja entre shards, aunque los
//   envio_id crezcan siempre hacia arriba (una shard key creciente mandaría
//   todo lo nuevo al mismo chunk).
// - Como la llave es el envío, todos los eventos de un envío caen en el mismo
//   chunk: consultar el historial de una guía no tiene que preguntarle a todos
//   los shards (consulta dirigida, no scatter-gather).
sh.enableSharding(BASE);
print(`\nSharding habilitado en la base ${BASE}`);

const yaShardeada = bd.getSiblingDB('config').collections
  .findOne({ _id: `${BASE}.${COLECCION_SHARDEADA}`, dropped: { $ne: true } });

if (yaShardeada) {
  print(`= ${COLECCION_SHARDEADA}: ya estaba shardeada por ${JSON.stringify(yaShardeada.key)}`);
} else {
  sh.shardCollection(`${BASE}.${COLECCION_SHARDEADA}`, { envio_id: 'hashed' });
  print(`+ ${COLECCION_SHARDEADA}: shardeada por { envio_id: "hashed" }`);
}

print('\nEstado del sharding:');
printjson(bd.getSiblingDB('config').shards.find().toArray().map(s => ({ shard: s._id, host: s.host })));
print('\nListo. Colecciones en ' + BASE + ': ' + bd.getCollectionNames().join(', '));
