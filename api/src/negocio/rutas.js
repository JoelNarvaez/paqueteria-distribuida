// Paso 4 — Asignar a ruta. MySQL aporta sucursal, vehículo y repartidor;
// Postgres guarda la ruta y sus paradas; Mongo registra el evento "en_reparto".
import { consultaMysql } from '../bd/mysql.js';
import { transaccionPg } from '../bd/postgres.js';
import { coleccion } from '../bd/mongo.js';
import { ErrorHttp, entero, escribirEnMongo } from '../util.js';

export async function asignarRuta(body) {
  const sucursalId = entero(body.sucursal_id, 'sucursal_id');
  const maxEnvios = Math.min(entero(body.max_envios ?? 20, 'max_envios'), 100);

  const [[sucursal], vehiculos, repartidores] = await Promise.all([
    consultaMysql('SELECT * FROM sucursales WHERE sucursal_id = ?', [sucursalId]),
    consultaMysql("SELECT vehiculo_id, tipo, placas FROM vehiculos WHERE sucursal_id = ? AND tipo = 'camioneta'", [sucursalId]),
    consultaMysql("SELECT empleado_id, nombre FROM empleados WHERE sucursal_id = ? AND puesto = 'repartidor' AND activo", [sucursalId]),
  ]);
  if (!sucursal) throw new ErrorHttp(404, `No existe la sucursal ${sucursalId}`);
  if (!vehiculos.length || !repartidores.length) throw new ErrorHttp(422, 'La sucursal no tiene camionetas o repartidores');
  const vehiculo = vehiculos[Math.floor(Math.random() * vehiculos.length)];
  const repartidor = repartidores[Math.floor(Math.random() * repartidores.length)];

  const { ruta, envios } = await transaccionPg(async tx => {
    // SKIP LOCKED: si dos peticiones arman rutas a la vez, no se pelean los mismos envíos.
    const { rows: envios } = await tx.query(
      `SELECT envio_id, region, guia FROM envios
       WHERE estado = 'pagado' AND sucursal_origen_id = $1
       ORDER BY fecha_creacion LIMIT $2 FOR UPDATE SKIP LOCKED`, [sucursalId, maxEnvios]);
    if (!envios.length) throw new ErrorHttp(409, `La sucursal ${sucursalId} no tiene envíos pagados por repartir`);

    const { rows: [ruta] } = await tx.query(
      "INSERT INTO rutas (sucursal_id, vehiculo_id, repartidor_id, estado) VALUES ($1, $2, $3, 'en_curso') RETURNING *",
      [sucursalId, vehiculo.vehiculo_id, repartidor.empleado_id]);
    for (const [i, e] of envios.entries()) {
      await tx.query('INSERT INTO asignaciones_ruta (ruta_id, envio_id, region, orden_entrega) VALUES ($1, $2, $3, $4)',
        [ruta.ruta_id, e.envio_id, e.region, i + 1]);
      await tx.query("UPDATE envios SET estado = 'en_ruta' WHERE envio_id = $1 AND region = $2", [e.envio_id, e.region]);
    }
    return { ruta, envios };
  });

  const advertencias = [];
  await escribirEnMongo('eventos en_reparto', () => coleccion('eventos_rastreo').insertMany(envios.map(e => ({
    envio_id: e.envio_id, guia: e.guia, tipo: 'en_reparto', fecha: new Date(),
    sucursal_id: sucursalId, ubicacion: { ciudad: sucursal.ciudad, estado: sucursal.estado },
    detalle: { ruta_id: ruta.ruta_id, vehiculo: vehiculo.placas, repartidor: repartidor.nombre },
  }))), advertencias);

  return { ruta, vehiculo, repartidor, envios: envios.map(e => e.envio_id), advertencias };
}
