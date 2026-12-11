// Simulador de transacciones de la paquetería.
//
// Genera operaciones del proceso de negocio contra la API, sin intervención
// manual, en volúmenes de decenas, cientos y miles (lo que pide el proyecto).
// Mide cuántas operaciones por segundo se logran, cuánto tardan y cuántas
// fallan, y guarda un reporte para el entregable.
//
// Uso (desde la carpeta simulador/):
//   npm install
//   npm run rampa                  # decenas -> cientos -> miles, una etapa tras otra
//   npm run simular -- --operaciones=500 --concurrencia=10
//   npm run demo                   # 10 minutos de carga constante (para las pruebas de fallas)
//   npm run simular -- --escenario=nuevoEnvio --operaciones=100
//   npm run simular:local          # contra la API de despliegue/local
//
// Opciones:
//   --api=URL[,URL]        API(s) a las que se le pega, separadas por coma. Usa la
//                          primera y cambia a la siguiente si deja de responder
//                          (por omisión, la de PC1 y la de respaldo de PC2 del .env)
//   --operaciones=N        cuántas operaciones correr
//   --concurrencia=N       cuántas en paralelo (clientes simultáneos)
//   --duracion=S           correr S segundos en vez de un número fijo de operaciones
//   --escenario=nombre     nuevoEnvio | rastreo | consulta | reparto (por omisión: mixto)
//   --rampa                corre las tres etapas de la rampa
//   --sin-bd               no consulta MySQL para armar el catálogo (usa IDs por omisión)
//   --timeout=ms           tiempo máximo por petición (15000 por omisión)

import { writeFile, mkdir } from 'node:fs/promises';
import { ClienteApi } from './cliente-api.js';
import { ESCENARIOS, elegirEscenario } from './escenarios.js';

// -----------------------------------------------------------------------------
// Argumentos
// -----------------------------------------------------------------------------
const args = new Map(process.argv.slice(2)
  .filter(a => a.startsWith('--'))
  .map(a => {
    const [clave, valor = 'true'] = a.replace(/^--/, '').split('=');
    return [clave, valor];
  }));

const env = process.env;
const puertoApi = env.API_PUERTO ?? 8080;
const apisPorOmision = [env.PC1_IP ?? '127.0.0.1', env.PC2_IP]
  .filter(Boolean).map(ip => `http://${ip}:${puertoApi}`).join(',');
const opciones = {
  api: args.get('api') ?? apisPorOmision,
  operaciones: Number(args.get('operaciones') ?? 200),
  concurrencia: Number(args.get('concurrencia') ?? 8),
  duracion: args.has('duracion') ? Number(args.get('duracion')) : null,
  escenario: args.get('escenario') ?? null,
  rampa: args.has('rampa'),
  sinBd: args.has('sin-bd'),
  timeoutMs: Number(args.get('timeout') ?? 15000),
};
const apis = opciones.api.split(',').map(u => u.trim()).filter(Boolean);

// Aviso en pantalla cuando el simulador pasa a la API de respaldo: en la demo
// marca el momento en que se tumbó la PC de la API.
const avisarCambioApi = (de, a) => console.log(`\n  ⚠ ${de} no responde, se cambia a ${a}`);

// Etapas de la rampa: decenas, cientos y miles de operaciones.
const RAMPA = [
  { nombre: 'decenas', operaciones: 50, concurrencia: 2 },
  { nombre: 'cientos', operaciones: 500, concurrencia: 10 },
  { nombre: 'miles', operaciones: 3000, concurrencia: 30 },
];

if (opciones.escenario && !ESCENARIOS[opciones.escenario]) {
  console.error(`Escenario desconocido: ${opciones.escenario}. Opciones: ${Object.keys(ESCENARIOS).join(', ')}`);
  process.exit(1);
}

// -----------------------------------------------------------------------------
// Estado compartido: envíos ya creados, para rastrearlos y consultarlos después
// -----------------------------------------------------------------------------
class Estado {
  constructor(maximo = 1000) {
    this.ids = [];
    this.maximo = maximo;
  }
  recordarEnvio(id) {
    this.ids.push(id);
    if (this.ids.length > this.maximo) this.ids.shift(); // solo los más recientes
  }
  olvidarEnvio(id) {
    const i = this.ids.indexOf(id);
    if (i >= 0) this.ids.splice(i, 1);
  }
  envioAlAzar() {
    if (!this.ids.length) return null;
    return this.ids[Math.floor(Math.random() * this.ids.length)];
  }
}

// -----------------------------------------------------------------------------
// Métricas
// -----------------------------------------------------------------------------
const percentil = (ordenados, p) => {
  if (!ordenados.length) return 0;
  const i = Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1);
  return ordenados[i];
};

class Metricas {
  constructor() {
    this.llamadas = 0;
    this.errores = 0;
    this.porServicio = new Map();   // servicio -> { n, errores, ms[] }
    this.porCodigo = new Map();     // código HTTP -> n
    this.porEscenario = new Map();  // escenario -> { n, ok, fallas }
    this.mensajes = new Map();      // mensaje de error -> n
    this.inicio = performance.now();
    this.fin = null;
  }

  // La llama el ClienteApi en cada petición HTTP.
  registrarLlamada({ servicio, codigo, ok, ms, error }) {
    this.llamadas++;
    if (!ok) this.errores++;
    if (!this.porServicio.has(servicio)) this.porServicio.set(servicio, { n: 0, errores: 0, ms: [] });
    const s = this.porServicio.get(servicio);
    s.n++; s.ms.push(ms);
    if (!ok) s.errores++;
    this.porCodigo.set(codigo, (this.porCodigo.get(codigo) ?? 0) + 1);
    if (error) this.mensajes.set(error, (this.mensajes.get(error) ?? 0) + 1);
  }

  // La llama el simulador al terminar cada operación de negocio (un escenario).
  registrarOperacion(resultado) {
    const nombre = resultado.escenario;
    if (!this.porEscenario.has(nombre)) this.porEscenario.set(nombre, { n: 0, ok: 0, fallas: 0 });
    const e = this.porEscenario.get(nombre);
    e.n++;
    resultado.ok ? e.ok++ : e.fallas++;
  }

  get operaciones() {
    return [...this.porEscenario.values()].reduce((s, e) => s + e.n, 0);
  }

  get segundos() {
    return ((this.fin ?? performance.now()) - this.inicio) / 1000;
  }

  resumen() {
    const todas = [...this.porServicio.values()].flatMap(s => s.ms).sort((a, b) => a - b);
    return {
      operaciones: this.operaciones,
      llamadas_http: this.llamadas,
      errores: this.errores,
      porcentaje_error: this.llamadas ? Number((100 * this.errores / this.llamadas).toFixed(2)) : 0,
      segundos: Number(this.segundos.toFixed(2)),
      operaciones_por_segundo: Number((this.operaciones / this.segundos).toFixed(2)),
      llamadas_por_segundo: Number((this.llamadas / this.segundos).toFixed(2)),
      latencia_ms: {
        p50: Number(percentil(todas, 50).toFixed(1)),
        p95: Number(percentil(todas, 95).toFixed(1)),
        p99: Number(percentil(todas, 99).toFixed(1)),
        max: Number((todas[todas.length - 1] ?? 0).toFixed(1)),
      },
      por_servicio: Object.fromEntries([...this.porServicio].map(([nombre, s]) => {
        const ordenados = [...s.ms].sort((a, b) => a - b);
        return [nombre, {
          llamadas: s.n, errores: s.errores,
          p50: Number(percentil(ordenados, 50).toFixed(1)),
          p95: Number(percentil(ordenados, 95).toFixed(1)),
        }];
      })),
      por_escenario: Object.fromEntries(this.porEscenario),
      por_codigo: Object.fromEntries([...this.porCodigo].sort((a, b) => a[0] - b[0])),
      errores_frecuentes: Object.fromEntries([...this.mensajes].sort((a, b) => b[1] - a[1]).slice(0, 5)),
    };
  }
}

// -----------------------------------------------------------------------------
// Catálogo: clientes, direcciones y sucursales que existen de verdad
// -----------------------------------------------------------------------------
// Se lee UNA vez de MySQL al arrancar (solo lectura). Después el simulador ya
// no toca las bases: todo pasa por la API, como pide el proyecto.
async function cargarCatalogo() {
  if (opciones.sinBd) return catalogoPorOmision();
  try {
    const mysql = await import('mysql2/promise');
    const con = await mysql.default.createConnection({
      host: env.MYSQL_HOST ?? '127.0.0.1',
      port: Number(env.MYSQL_PUERTO ?? 6446),
      user: env.MYSQL_APP_USER, password: env.MYSQL_APP_PASSWORD, database: env.MYSQL_DATABASE,
    });
    const [direcciones] = await con.query(
      'SELECT direccion_id, cliente_id FROM direcciones ORDER BY direccion_id LIMIT 20000');
    const [sucursales] = await con.query('SELECT sucursal_id FROM sucursales');
    await con.end();
    if (!direcciones.length || !sucursales.length) throw new Error('MySQL no tiene datos de prueba');

    const porCliente = new Map();
    for (const d of direcciones) {
      if (!porCliente.has(d.cliente_id)) porCliente.set(d.cliente_id, []);
      porCliente.get(d.cliente_id).push(d.direccion_id);
    }
    return {
      clientes: [...porCliente].map(([cliente_id, dirs]) => ({ cliente_id, direcciones: dirs })),
      direcciones: direcciones.map(d => d.direccion_id),
      sucursales: sucursales.map(s => s.sucursal_id),
      origen: 'MySQL',
    };
  } catch (err) {
    console.log(`  (no se pudo leer el catálogo de MySQL: ${err.message})`);
    console.log('  se usan los IDs por omisión; si fallan las cotizaciones, corre el generador de datos');
    return catalogoPorOmision();
  }
}

// Respaldo sin base de datos: el generador crea 15,000 clientes y le da a cada
// uno su primera dirección con el mismo número (cliente 7 -> dirección 7).
function catalogoPorOmision() {
  const n = 15000;
  return {
    clientes: Array.from({ length: n }, (_, i) => ({ cliente_id: i + 1, direcciones: [i + 1] })),
    direcciones: Array.from({ length: 20000 }, (_, i) => i + 1),
    sucursales: Array.from({ length: 30 }, (_, i) => i + 1),
    origen: 'valores por omisión',
  };
}

// -----------------------------------------------------------------------------
// Una etapa de carga
// -----------------------------------------------------------------------------
async function correrEtapa({ nombre, operaciones, concurrencia, duracion }, catalogo, estado) {
  const metricas = new Metricas();
  const api = new ClienteApi({
    urls: apis,
    timeoutMs: opciones.timeoutMs,
    alCambiarApi: avisarCambioApi,
    alRegistrar: r => metricas.registrarLlamada(r),
  });
  const nombres = opciones.escenario ? [opciones.escenario] : Object.keys(ESCENARIOS);
  const limite = duracion ? performance.now() + duracion * 1000 : null;
  let restantes = duracion ? Infinity : operaciones;

  const objetivo = duracion ? `${duracion} s` : `${operaciones} operaciones`;
  console.log(`\n▶ Etapa ${nombre}: ${objetivo} con concurrencia ${concurrencia}`);

  // Avance cada 2 s: en la demo deja ver el efecto de tumbar un servicio.
  const avance = setInterval(() => {
    const r = metricas;
    process.stdout.write(`\r  ${r.operaciones} operaciones · ${(r.operaciones / r.segundos).toFixed(1)} op/s · ${r.errores} errores   `);
  }, 2000);

  // Un "trabajador" es un cliente simultáneo: toma una operación tras otra.
  const trabajador = async () => {
    while (restantes > 0 && (!limite || performance.now() < limite)) {
      restantes--;
      const nombreEscenario = nombres.length === 1 ? nombres[0] : elegirEscenario(nombres);
      try {
        const resultado = await ESCENARIOS[nombreEscenario].fn(api, catalogo, estado);
        metricas.registrarOperacion(resultado);
      } catch (err) {
        // Un error inesperado del simulador no debe detener la carga.
        metricas.registrarOperacion({ escenario: nombreEscenario, ok: false, motivo: err.message });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrencia }, trabajador));
  metricas.fin = performance.now();
  clearInterval(avance);
  process.stdout.write('\r' + ' '.repeat(70) + '\r');   // borra la línea de avance

  const resumen = metricas.resumen();
  imprimirResumen(nombre, resumen);
  return { etapa: nombre, objetivo, concurrencia, ...resumen };
}

function imprimirResumen(nombre, r) {
  console.log(`  Etapa ${nombre}: ${r.operaciones} operaciones en ${r.segundos} s ` +
    `(${r.operaciones_por_segundo} op/s · ${r.llamadas_por_segundo} llamadas HTTP/s)`);
  console.log(`  Latencia: p50 ${r.latencia_ms.p50} ms · p95 ${r.latencia_ms.p95} ms · p99 ${r.latencia_ms.p99} ms · máx ${r.latencia_ms.max} ms`);
  console.log(`  Errores: ${r.errores} de ${r.llamadas_http} llamadas (${r.porcentaje_error} %) · códigos: ` +
    Object.entries(r.por_codigo).map(([c, n]) => `${c === '0' ? 'sin respuesta' : c}=${n}`).join(' '));
  console.table(Object.fromEntries(Object.entries(r.por_escenario).map(([k, v]) => [k, v])));
  if (Object.keys(r.errores_frecuentes).length) {
    console.log('  Errores más frecuentes:');
    for (const [mensaje, n] of Object.entries(r.errores_frecuentes)) console.log(`    ${n}×  ${mensaje}`);
  }
}

// -----------------------------------------------------------------------------
// Principal
// -----------------------------------------------------------------------------
async function main() {
  console.log(`Simulador de paquetería → ${opciones.api}`);

  // Antes de empezar: ¿la API ve a los tres gestores?
  const api = new ClienteApi({ urls: apis, timeoutMs: 5000, alCambiarApi: avisarCambioApi });
  const salud = await api.salud();
  if (salud.codigo === 0) {
    console.error(`La API no responde (${salud.error}). Revisa que esté levantada en ${opciones.api}.`);
    process.exit(1);
  }
  console.log(`Salud de la API (${salud.codigo}): ${JSON.stringify(salud.datos)}`);
  if (!salud.ok) console.log('AVISO: la API reporta un gestor caído. Se corre igual (útil si es una prueba de falla).');

  const catalogo = await cargarCatalogo();
  console.log(`Catálogo (${catalogo.origen}): ${catalogo.clientes.length} clientes, ` +
    `${catalogo.direcciones.length} direcciones, ${catalogo.sucursales.length} sucursales`);

  const estado = new Estado();
  const etapas = opciones.rampa
    ? RAMPA
    : [{ nombre: opciones.duracion ? 'carga sostenida' : 'única',
         operaciones: opciones.operaciones, concurrencia: opciones.concurrencia, duracion: opciones.duracion }];

  const resultados = [];
  for (const etapa of etapas) resultados.push(await correrEtapa(etapa, catalogo, estado));

  // Reporte para el entregable.
  const marca = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const reporte = {
    fecha: new Date().toISOString(),
    api: opciones.api,
    escenario: opciones.escenario ?? 'mixto',
    etapas: resultados,
  };
  await mkdir('salida', { recursive: true });
  const ruta = `salida/reporte-${marca}.json`;
  await writeFile(ruta, JSON.stringify(reporte, null, 2) + '\n');

  console.log('\nResumen de la corrida');
  console.table(resultados.map(r => ({
    etapa: r.etapa, objetivo: r.objetivo, concurrencia: r.concurrencia,
    operaciones: r.operaciones, 'op/s': r.operaciones_por_segundo,
    'p95 ms': r.latencia_ms.p95, errores: r.errores, '% error': r.porcentaje_error,
  })));
  console.log(`Reporte guardado en simulador/${ruta}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
