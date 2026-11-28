// PostgreSQL (operación). Hay un primario y un standby de solo lectura.
// node-postgres no soporta varios hosts, así que la API busca al primario ella misma:
// revisa todos los nodos y se queda con el que responde pg_is_in_recovery() = false.
// Si una consulta falla por conexión (o porque el nodo ya no acepta escrituras),
// se descarta el pool y la siguiente consulta vuelve a buscar al primario.
// Así, al promover el standby, la API se pasa sola al nuevo primario.
//
// Protección contra "dos primarios" (split-brain): si el primario viejo vuelve a
// arrancar después de un failover, también dirá que es primario. Cada promoción
// abre un timeline nuevo, así que se elige el primario con el timeline más alto.
import pg from 'pg';
import { config } from '../config.js';

// NUMERIC y BIGINT como número (los montos y IDs de este sistema caben de sobra).
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
// DATE como texto 'YYYY-MM-DD': convertido a Date se corre por la zona horaria.
pg.types.setTypeParser(pg.types.builtins.DATE, valor => valor);

const { nodos, ...credenciales } = config.postgres;
const nombre = nodo => `${nodo.host}:${nodo.port}`;
let pool = null;
let buscando = null;
export let hostPrimario = null;

// Errores que indican que el nodo cayó o dejó de ser primario.
const ERRORES_DE_NODO = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND',
  '57P01', '57P02', '57P03', // admin_shutdown, crash_shutdown, cannot_connect_now
  '25006', // read_only_sql_transaction: el nodo es standby
]);

// Devuelve el timeline si el nodo es primario, o null si es standby o no responde.
async function timelineSiEsPrimario(nodo) {
  const cliente = new pg.Client({ ...nodo, ...credenciales, connectionTimeoutMillis: 2000 });
  try {
    await cliente.connect();
    const { rows: [r] } = await cliente.query('SELECT pg_is_in_recovery() AS standby');
    if (r.standby) return null;
    // Los primeros 8 dígitos hexadecimales del archivo WAL actual son el timeline.
    const { rows: [w] } = await cliente.query('SELECT pg_walfile_name(pg_current_wal_lsn()) AS archivo');
    return parseInt(w.archivo.slice(0, 8), 16);
  } catch {
    return null; // nodo caído
  } finally {
    await cliente.end().catch(() => {});
  }
}

async function buscarPrimario() {
  const timelines = await Promise.all(nodos.map(timelineSiEsPrimario));
  const primarios = nodos.map((nodo, i) => ({ nodo, timeline: timelines[i] })).filter(p => p.timeline !== null);
  if (!primarios.length) throw new Error(`No hay PostgreSQL primario disponible (${nodos.map(nombre).join(', ')})`);
  if (primarios.length > 1) {
    console.warn('[postgres] ¡Hay más de un primario!', primarios.map(p => `${nombre(p.nodo)} (timeline ${p.timeline})`).join(', '),
      '— se usa el de timeline más alto.');
  }
  const elegido = primarios.reduce((a, b) => (b.timeline > a.timeline ? b : a));
  hostPrimario = nombre(elegido.nodo);
  const nuevo = new pg.Pool({ ...elegido.nodo, ...credenciales, max: 10, connectionTimeoutMillis: 3000 });
  nuevo.on('error', () => descartarPool()); // conexión inactiva que se cae
  return nuevo;
}

async function obtenerPool() {
  if (pool) return pool;
  // Si llegan varias peticiones a la vez, todas esperan la misma búsqueda.
  buscando ??= buscarPrimario().finally(() => { buscando = null; });
  pool = await buscando;
  return pool;
}

function descartarPool() {
  if (!pool) return;
  pool.end().catch(() => {});
  pool = null;
  hostPrimario = null;
}

function revisarError(err) {
  if (ERRORES_DE_NODO.has(err.code) || /terminat|Connection/i.test(err.message)) descartarPool();
  throw err;
}

export async function consultaPg(sql, params = []) {
  const p = await obtenerPool();
  try {
    const { rows } = await p.query(sql, params);
    return rows;
  } catch (err) {
    revisarError(err);
  }
}

// Ejecuta fn(cliente) dentro de BEGIN/COMMIT; si algo falla hace ROLLBACK.
export async function transaccionPg(fn) {
  const p = await obtenerPool();
  let cliente;
  try {
    cliente = await p.connect();
    await cliente.query('BEGIN');
    const resultado = await fn(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (err) {
    await cliente?.query('ROLLBACK').catch(() => {});
    revisarError(err);
  } finally {
    cliente?.release();
  }
}
