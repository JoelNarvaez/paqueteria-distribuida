// Paso 2 — Crear envío (Postgres + evento en Mongo) y consulta del envío completo.
import { consultaMysql } from '../bd/mysql.js';
import { consultaPg, transaccionPg } from '../bd/postgres.js';
import { coleccion } from '../bd/mongo.js';
import { cotizar } from './cotizar.js';
import { DIAS_ENTREGA } from './costos.js';
import { generarGuia } from './guias.js';
import { ErrorHttp, entero, escribirEnMongo } from '../util.js';

const DIA_MS = 24 * 60 * 60 * 1000;

// Busca un envío por ID sin saber su región: Postgres revisa las 4 particiones.
export async function obtenerEnvio(envioId) {
  const id = entero(envioId, 'envio_id');
  const [envio] = await consultaPg('SELECT * FROM envios WHERE envio_id = $1', [id]);
  if (!envio) throw new ErrorHttp(404, `No existe el envío ${id}`);
  return envio;
}

export async function crearEnvio(body) {
  const c = await cotizar(body);
  const region = c.origen.region; // decide en qué partición (fragmento) cae el envío

  // Sucursal que recolecta: de la región del origen, de preferencia del mismo estado.
  const [sucursal] = await consultaMysql(
    'SELECT sucursal_id, ciudad, estado FROM sucursales WHERE region = ? ORDER BY (estado = ?) DESC, RAND() LIMIT 1',
    [region, c.origen.estado]);
  if (!sucursal) throw new ErrorHttp(422, `No hay sucursales en la región ${region}`);

  const fechaEstimada = new Date(Date.now() + DIAS_ENTREGA[c.solicitud.tipo_servicio] * DIA_MS);

  // Envío y paquetes en UNA transacción: o quedan todos o ninguno.
  const envio = await transaccionPg(async tx => {
    const { rows: [{ id }] } = await tx.query("SELECT nextval('envios_envio_id_seq') AS id");
    const { rows: [nuevo] } = await tx.query(
      `INSERT INTO envios (envio_id, region, guia, cliente_id, dir_origen_id, dir_destino_id,
         sucursal_origen_id, tipo_servicio, costo, fecha_entrega_estimada)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [id, region, generarGuia(id, region), c.solicitud.cliente_id, c.solicitud.dir_origen_id,
        c.solicitud.dir_destino_id, sucursal.sucursal_id, c.solicitud.tipo_servicio, c.subtotal, fechaEstimada]);
    for (const p of c.solicitud.paquetes) {
      await tx.query(
        `INSERT INTO paquetes (envio_id, region, peso_kg, largo_cm, ancho_cm, alto_cm, descripcion, valor_declarado)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, region, p.peso_kg, p.largo_cm, p.ancho_cm, p.alto_cm, p.descripcion, p.valor_declarado]);
    }
    return nuevo;
  });

  const advertencias = [];
  await escribirEnMongo('evento recolectado', () => coleccion('eventos_rastreo').insertOne({
    envio_id: envio.envio_id, guia: envio.guia, tipo: 'recolectado', fecha: new Date(),
    sucursal_id: sucursal.sucursal_id, ubicacion: { ciudad: sucursal.ciudad, estado: sucursal.estado },
    detalle: { paquetes: c.solicitud.paquetes.length, peso_facturable: c.peso_facturable },
  }), advertencias);

  return { envio, total_a_pagar: c.total, advertencias };
}

// Vista completa de un envío juntando los tres gestores.
// Si MySQL o Mongo no responden, se devuelve lo que sí se pudo leer.
export async function consultarEnvio(envioId) {
  const envio = await obtenerEnvio(envioId);
  const id = envio.envio_id;

  const [paquetes, pagos, asignacion] = await Promise.all([
    consultaPg('SELECT * FROM paquetes WHERE envio_id = $1 AND region = $2', [id, envio.region]),
    consultaPg('SELECT * FROM pagos WHERE envio_id = $1 AND region = $2 ORDER BY fecha', [id, envio.region]),
    consultaPg('SELECT * FROM asignaciones_ruta WHERE envio_id = $1 AND region = $2', [id, envio.region]),
  ]);

  const [cliente, factura, eventos] = await Promise.allSettled([
    consultaMysql('SELECT cliente_id, nombre, email FROM clientes_contacto WHERE cliente_id = ?', [envio.cliente_id]),
    consultaMysql('SELECT * FROM facturas WHERE envio_id = ?', [id]),
    coleccion('eventos_rastreo').find({ envio_id: id }, { projection: { _id: 0 } }).sort({ fecha: 1 }).toArray(),
  ]);
  const valor = (r, fn) => (r.status === 'fulfilled' ? fn(r.value) : { error: r.reason.message });

  return {
    envio, paquetes, pagos, asignacion: asignacion[0] ?? null,
    cliente: valor(cliente, f => f[0] ?? null),
    factura: valor(factura, f => f[0] ?? null),
    rastreo: valor(eventos, e => e),
  };
}
