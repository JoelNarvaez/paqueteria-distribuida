// Generador de datos de prueba para MySQL (~70k registros) y PostgreSQL (~87k).
//
// Los IDs se asignan aquí mismo, así los datos quedan coherentes entre gestores:
// cada envío (Postgres) apunta a un cliente, direcciones y sucursal que existen en MySQL,
// y cada factura (MySQL) apunta a un envío pagado que existe en Postgres.
//
// Uso:  npm run generar              (contra el cluster, con el .env de la raíz)
//       npm run generar:local        (contra despliegue/local)
//       agregar -- --reiniciar       para vaciar las tablas antes de generar
//
// Siempre escribe en el PRIMARIO: MySQL por el Router (puerto de escritura) y en
// Postgres busca el nodo que no está en recuperación. La replicación copia el resto.

import mysql from 'mysql2/promise';
import pg from 'pg';
import { fakerES_MX as faker } from '@faker-js/faker';
import { ESTADOS, SUCURSALES } from './regiones.js';
import { calcularCosto, DIAS_ENTREGA } from '../../api/src/negocio/costos.js';
import { generarGuia } from '../../api/src/negocio/guias.js';

const CANTIDAD = {
  clientes: 15000,
  direccionesExtra: 5000, // cada cliente tiene 1 dirección + 5,000 repartidas al azar = 20,000
  envios: 20000,
  diasHistoria: 90,
};

faker.seed(2026); // mismos datos en cada corrida
const reiniciar = process.argv.includes('--reiniciar');
const elegir = arr => arr[faker.number.int(arr.length - 1)];
const DIA_MS = 24 * 60 * 60 * 1000;

// -----------------------------------------------------------------------------
// Conexiones
// -----------------------------------------------------------------------------
const env = process.env;

async function conectarMysql() {
  return mysql.createConnection({
    host: env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(env.MYSQL_PUERTO ?? 6446),
    user: 'root',
    password: env.MYSQL_ROOT_PASSWORD,
    database: env.MYSQL_DATABASE,
  });
}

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

// -----------------------------------------------------------------------------
// Inserción por lotes
// -----------------------------------------------------------------------------
async function insertarMysql(con, tabla, columnas, filas) {
  for (let i = 0; i < filas.length; i += 2000) {
    const lote = filas.slice(i, i + 2000).map(f => columnas.map(c => f[c]));
    await con.query(`INSERT INTO ${tabla} (${columnas.join(',')}) VALUES ?`, [lote]);
  }
  console.log(`  MySQL ${tabla}: ${filas.length}`);
}

async function insertarPostgres(cliente, tabla, columnas, filas) {
  for (let i = 0; i < filas.length; i += 1000) {
    const lote = filas.slice(i, i + 1000);
    const valores = [];
    const tuplas = lote.map(f => {
      const marcas = columnas.map(c => { valores.push(f[c]); return `$${valores.length}`; });
      return `(${marcas.join(',')})`;
    });
    await cliente.query(`INSERT INTO ${tabla} (${columnas.join(',')}) VALUES ${tuplas.join(',')}`, valores);
  }
  console.log(`  Postgres ${tabla}: ${filas.length}`);
}

// -----------------------------------------------------------------------------
// Datos maestros (MySQL)
// -----------------------------------------------------------------------------
function generarSucursales() {
  return SUCURSALES.map((s, i) => ({ sucursal_id: i + 1, nombre: `Sucursal ${s.ciudad}`, ...s }));
}

function generarEmpleados(sucursales) {
  const plantilla = { repartidor: 8, almacenista: 4, cajero: 3, gerente: 1 }; // 16 x 30 = 480
  const empleados = [];
  for (const s of sucursales) {
    for (const [puesto, n] of Object.entries(plantilla)) {
      for (let k = 0; k < n; k++) empleados.push({ sucursal_id: s.sucursal_id, puesto });
    }
  }
  while (empleados.length < 500) empleados.push({ sucursal_id: elegir(sucursales).sucursal_id, puesto: 'repartidor' });
  return empleados.map((e, i) => ({ empleado_id: i + 1, nombre: faker.person.fullName(), activo: 1, ...e }));
}

function generarVehiculos(sucursales) {
  const flota = [['motocicleta', 3, 20], ['camioneta', 5, 800], ['camion', 2, 3500]]; // 10 x 30 = 300
  const vehiculos = [];
  for (const s of sucursales) {
    for (const [tipo, n, capacidad] of flota) {
      for (let k = 0; k < n; k++) {
        vehiculos.push({
          vehiculo_id: vehiculos.length + 1, sucursal_id: s.sucursal_id, tipo, capacidad_kg: capacidad,
          placas: `${faker.string.alpha({ length: 3, casing: 'upper' })}${String(vehiculos.length + 1).padStart(4, '0')}`,
        });
      }
    }
  }
  return vehiculos;
}

function generarTarifas() {
  const rangos = [[0, 1], [1, 5], [5, 10], [10, 20], [20, 30], [30, 50], [50, 70]];
  const servicios = [
    { tipo_servicio: 'estandar', base: 89, kg: 12, rangos: 7 },
    { tipo_servicio: 'express', base: 149, kg: 18, rangos: 7 },
    { tipo_servicio: 'dia_siguiente', base: 229, kg: 25, rangos: 6 }, // sin rango de 50-70 kg
  ];
  const tarifas = [];
  for (const s of servicios) {
    rangos.slice(0, s.rangos).forEach(([min, max], i) => tarifas.push({
      tarifa_id: tarifas.length + 1, tipo_servicio: s.tipo_servicio, peso_min: min, peso_max: max,
      precio_base: s.base + i * 20, precio_kg: s.kg - i, // más peso, menor precio por kg
    }));
  }
  return tarifas;
}

function generarRfc(esMoral, usados) {
  let rfc;
  do {
    const letras = faker.string.alpha({ length: esMoral ? 3 : 4, casing: 'upper' });
    const fecha = faker.date.between({ from: '1960-01-01', to: '2005-12-31' }).toISOString().slice(2, 10).replaceAll('-', '');
    rfc = letras + fecha + faker.string.alphanumeric({ length: 3, casing: 'upper' });
  } while (usados.has(rfc));
  usados.add(rfc);
  return rfc;
}

function generarClientes() {
  const contacto = [];
  const fiscal = [];
  const rfcs = new Set();
  for (let id = 1; id <= CANTIDAD.clientes; id++) {
    const esMoral = faker.number.float() < 0.2;
    const nombre = esMoral ? faker.company.name() : faker.person.fullName();
    contacto.push({
      cliente_id: id, nombre,
      telefono: faker.string.numeric({ length: 10, allowLeadingZeros: false }),
      email: `cliente${id}@${faker.internet.domainName()}`, // el id garantiza que no se repita
      fecha_registro: faker.date.past({ years: 3 }),
    });
    fiscal.push({
      cliente_id: id, rfc: generarRfc(esMoral, rfcs),
      razon_social: esMoral ? `${nombre} S.A. de C.V.` : nombre.toUpperCase(),
      regimen_fiscal: esMoral ? '601' : elegir(['605', '612', '626']),
      cp_fiscal: faker.string.numeric(5), uso_cfdi: elegir(['G01', 'G03', 'S01']),
    });
  }
  return { contacto, fiscal };
}

function generarDireccion(direccionId, clienteId) {
  const e = elegir(ESTADOS);
  return {
    direccion_id: direccionId, cliente_id: clienteId,
    calle: `${faker.location.street()} ${faker.location.buildingNumber()}`,
    colonia: `Col. ${faker.location.street().split(' ').slice(-1)[0]}`,
    ciudad: elegir(e.ciudades), estado: e.estado, region: e.region,
    cp: e.cp + faker.string.numeric(3),
  };
}

function generarDirecciones() {
  const direcciones = [];
  for (let c = 1; c <= CANTIDAD.clientes; c++) direcciones.push(generarDireccion(direcciones.length + 1, c));
  for (let k = 0; k < CANTIDAD.direccionesExtra; k++) {
    direcciones.push(generarDireccion(direcciones.length + 1, faker.number.int({ min: 1, max: CANTIDAD.clientes })));
  }
  return direcciones;
}

// -----------------------------------------------------------------------------
// Operación (Postgres) + facturas (MySQL)
// -----------------------------------------------------------------------------
function generarPaquete() {
  return {
    peso_kg: faker.number.float({ min: 0.2, max: 25, fractionDigits: 2 }),
    largo_cm: faker.number.int({ min: 10, max: 60 }),
    ancho_cm: faker.number.int({ min: 10, max: 40 }),
    alto_cm: faker.number.int({ min: 5, max: 30 }),
    descripcion: faker.commerce.productName().slice(0, 120),
    valor_declarado: faker.number.int({ min: 100, max: 15000 }),
  };
}

// El estado depende de la antigüedad: los envíos viejos ya se entregaron.
function estadoSegunEdad(dias) {
  if (dias < 1) return faker.number.float() < 0.5 ? 'creado' : 'pagado';
  if (dias < 3) return 'en_ruta';
  return faker.number.float() < 0.95 ? 'entregado' : 'incidencia';
}

function generarOperacion({ direcciones, sucursales, empleados, vehiculos, tarifas }) {
  const ahora = Date.now();
  const hoy = new Date(new Date().toDateString());
  const direccionesDe = new Map();
  for (const d of direcciones) {
    if (!direccionesDe.has(d.cliente_id)) direccionesDe.set(d.cliente_id, []);
    direccionesDe.get(d.cliente_id).push(d);
  }
  const sucursalesDe = region => sucursales.filter(s => s.region === region);
  const envios = [], paquetes = [], pagos = [], facturas = [], rutas = new Map(), asignaciones = [];

  for (let envioId = 1; envioId <= CANTIDAD.envios; envioId++) {
    const clienteId = faker.number.int({ min: 1, max: CANTIDAD.clientes });
    const origen = elegir(direccionesDe.get(clienteId));
    const destino = elegir(direcciones);
    const candidatas = sucursalesDe(origen.region);
    const sucursal = candidatas.find(s => s.estado === origen.estado) ?? elegir(candidatas);
    const tipoServicio = elegir(['estandar', 'estandar', 'express', 'dia_siguiente']);
    const paquetesEnvio = Array.from({ length: faker.number.float() < 0.75 ? 1 : 2 }, generarPaquete);
    const costo = calcularCosto(tarifas, tipoServicio, paquetesEnvio);
    const fecha = new Date(ahora - faker.number.float({ min: 0, max: CANTIDAD.diasHistoria }) * DIA_MS);
    const estado = estadoSegunEdad((ahora - fecha) / DIA_MS);
    const region = origen.region;

    envios.push({
      envio_id: envioId, region, guia: generarGuia(envioId, region), cliente_id: clienteId,
      dir_origen_id: origen.direccion_id, dir_destino_id: destino.direccion_id,
      sucursal_origen_id: sucursal.sucursal_id, tipo_servicio: tipoServicio, estado,
      costo: costo.subtotal, fecha_creacion: fecha,
      fecha_entrega_estimada: new Date(fecha.getTime() + DIAS_ENTREGA[tipoServicio] * DIA_MS),
    });
    for (const p of paquetesEnvio) paquetes.push({ paquete_id: paquetes.length + 1, envio_id: envioId, region, ...p });

    if (estado === 'creado') continue;
    const fechaPago = new Date(fecha.getTime() + 10 * 60 * 1000);
    pagos.push({
      pago_id: pagos.length + 1, envio_id: envioId, region, monto: costo.total,
      metodo: elegir(['efectivo', 'tarjeta', 'tarjeta', 'transferencia']), estado: 'aprobado', fecha: fechaPago,
    });
    facturas.push({
      factura_id: facturas.length + 1, envio_id: envioId, cliente_id: clienteId,
      subtotal: costo.subtotal, iva: costo.iva, total: costo.total, fecha: fechaPago,
    });

    if (estado === 'pagado') continue;
    // Una ruta por sucursal y día: al día siguiente de la creación (o hoy).
    const fechaRuta = new Date(Math.min(fecha.getTime() + DIA_MS, hoy.getTime()));
    const dia = fechaRuta.toISOString().slice(0, 10);
    const clave = `${sucursal.sucursal_id}|${dia}`;
    if (!rutas.has(clave)) {
      rutas.set(clave, {
        ruta_id: rutas.size + 1, sucursal_id: sucursal.sucursal_id, fecha: dia,
        vehiculo_id: elegir(vehiculos.filter(v => v.sucursal_id === sucursal.sucursal_id)).vehiculo_id,
        repartidor_id: elegir(empleados.filter(e => e.sucursal_id === sucursal.sucursal_id && e.puesto === 'repartidor')).empleado_id,
        estado: estado === 'en_ruta' ? 'en_curso' : 'terminada', paradas: 0,
      });
    }
    const ruta = rutas.get(clave);
    if (estado === 'en_ruta') ruta.estado = 'en_curso';
    asignaciones.push({
      ruta_id: ruta.ruta_id, envio_id: envioId, region, orden_entrega: ++ruta.paradas,
      estado: { en_ruta: 'pendiente', entregado: 'entregado', incidencia: 'fallido' }[estado],
    });
  }
  return { envios, paquetes, pagos, facturas, rutas: [...rutas.values()], asignaciones };
}

// -----------------------------------------------------------------------------
// Principal
// -----------------------------------------------------------------------------
async function vaciar(my, pgc) {
  console.log('Vaciando tablas...');
  await my.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const t of ['facturas', 'direcciones', 'clientes_fiscal', 'clientes_contacto', 'tarifas', 'vehiculos', 'empleados', 'sucursales']) {
    await my.query(`TRUNCATE TABLE ${t}`);
  }
  await my.query('SET FOREIGN_KEY_CHECKS = 1');
  await pgc.query('TRUNCATE asignaciones_ruta, rutas, pagos, paquetes, envios RESTART IDENTITY');
}

async function main() {
  const my = await conectarMysql();
  const pgc = await conectarPostgresPrimario();
  console.log(`MySQL: ${my.config.host}:${my.config.port} · Postgres primario: ${pgc.host}`);

  if (reiniciar) await vaciar(my, pgc);
  const [[{ n }]] = await my.query('SELECT COUNT(*) AS n FROM clientes_contacto');
  const { rows } = await pgc.query('SELECT COUNT(*)::int AS n FROM envios');
  if (n > 0 || rows[0].n > 0) {
    throw new Error('Las tablas ya tienen datos. Corre con --reiniciar para vaciarlas primero.');
  }

  console.log('Generando datos...');
  const sucursales = generarSucursales();
  const empleados = generarEmpleados(sucursales);
  const vehiculos = generarVehiculos(sucursales);
  const tarifas = generarTarifas();
  const clientes = generarClientes();
  const direcciones = generarDirecciones();
  const op = generarOperacion({ direcciones, sucursales, empleados, vehiculos, tarifas });

  console.log('Insertando en MySQL...');
  await insertarMysql(my, 'sucursales', ['sucursal_id', 'nombre', 'ciudad', 'estado', 'region'], sucursales);
  await insertarMysql(my, 'empleados', ['empleado_id', 'sucursal_id', 'nombre', 'puesto', 'activo'], empleados);
  await insertarMysql(my, 'vehiculos', ['vehiculo_id', 'sucursal_id', 'placas', 'tipo', 'capacidad_kg'], vehiculos);
  await insertarMysql(my, 'tarifas', ['tarifa_id', 'tipo_servicio', 'peso_min', 'peso_max', 'precio_base', 'precio_kg'], tarifas);
  await insertarMysql(my, 'clientes_contacto', ['cliente_id', 'nombre', 'telefono', 'email', 'fecha_registro'], clientes.contacto);
  await insertarMysql(my, 'clientes_fiscal', ['cliente_id', 'rfc', 'razon_social', 'regimen_fiscal', 'cp_fiscal', 'uso_cfdi'], clientes.fiscal);
  await insertarMysql(my, 'direcciones', ['direccion_id', 'cliente_id', 'calle', 'colonia', 'ciudad', 'estado', 'cp', 'region'], direcciones);
  await insertarMysql(my, 'facturas', ['factura_id', 'envio_id', 'cliente_id', 'subtotal', 'iva', 'total', 'fecha'], op.facturas);

  console.log('Insertando en PostgreSQL...');
  await pgc.query('BEGIN');
  await insertarPostgres(pgc, 'envios', ['envio_id', 'region', 'guia', 'cliente_id', 'dir_origen_id', 'dir_destino_id',
    'sucursal_origen_id', 'tipo_servicio', 'estado', 'costo', 'fecha_creacion', 'fecha_entrega_estimada'], op.envios);
  await insertarPostgres(pgc, 'paquetes', ['paquete_id', 'envio_id', 'region', 'peso_kg', 'largo_cm', 'ancho_cm',
    'alto_cm', 'descripcion', 'valor_declarado'], op.paquetes);
  await insertarPostgres(pgc, 'pagos', ['pago_id', 'envio_id', 'region', 'monto', 'metodo', 'estado', 'fecha'], op.pagos);
  await insertarPostgres(pgc, 'rutas', ['ruta_id', 'sucursal_id', 'vehiculo_id', 'repartidor_id', 'fecha', 'estado'], op.rutas);
  await insertarPostgres(pgc, 'asignaciones_ruta', ['ruta_id', 'envio_id', 'region', 'orden_entrega', 'estado'], op.asignaciones);
  // Los IDs se insertaron a mano: las secuencias deben seguir después del último.
  for (const [tabla, columna] of [['envios', 'envio_id'], ['paquetes', 'paquete_id'], ['pagos', 'pago_id'], ['rutas', 'ruta_id']]) {
    await pgc.query(`SELECT setval(pg_get_serial_sequence('${tabla}', '${columna}'), (SELECT MAX(${columna}) FROM ${tabla}))`);
  }
  await pgc.query('COMMIT');

  const totalMysql = sucursales.length + empleados.length + vehiculos.length + tarifas.length +
    clientes.contacto.length * 2 + direcciones.length + op.facturas.length;
  const totalPg = op.envios.length + op.paquetes.length + op.pagos.length + op.rutas.length + op.asignaciones.length;
  console.log(`\nListo. MySQL: ${totalMysql} registros · PostgreSQL: ${totalPg} registros`);

  await my.end();
  await pgc.end();
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
