// Paso 6 — Entregar. Postgres actualiza el estado; Mongo guarda la evidencia
// (o la incidencia si falló) y notifica al cliente.
import { consultaPg, transaccionPg } from '../bd/postgres.js';
import { coleccion } from '../bd/mongo.js';
import { obtenerEnvio } from './envios.js';
import { ErrorHttp, escribirEnMongo, opcion } from '../util.js';

const MOTIVOS = ['destinatario_ausente', 'direccion_incorrecta', 'danio', 'extravio'];

export async function entregarEnvio(envioId, body) {
  const exitosa = body.exitosa !== false;
  const motivo = exitosa ? null : opcion(body.motivo, MOTIVOS, 'motivo');
  if (exitosa && !body.recibio) throw new ErrorHttp(400, 'recibio (nombre de quien recibe) es obligatorio');

  const envio = await obtenerEnvio(envioId);
  if (envio.estado !== 'en_ruta') throw new ErrorHttp(409, `Solo se entrega un envío en ruta (está ${envio.estado})`);
  const [asignacion] = await consultaPg(
    "SELECT ruta_id FROM asignaciones_ruta WHERE envio_id = $1 AND region = $2 AND estado = 'pendiente'",
    [envio.envio_id, envio.region]);

  await transaccionPg(async tx => {
    await tx.query('UPDATE envios SET estado = $1 WHERE envio_id = $2 AND region = $3',
      [exitosa ? 'entregado' : 'incidencia', envio.envio_id, envio.region]);
    if (!asignacion) return;
    await tx.query('UPDATE asignaciones_ruta SET estado = $1 WHERE ruta_id = $2 AND envio_id = $3 AND region = $4',
      [exitosa ? 'entregado' : 'fallido', asignacion.ruta_id, envio.envio_id, envio.region]);
    // La ruta termina cuando ya no le quedan paradas pendientes.
    await tx.query(
      `UPDATE rutas SET estado = 'terminada' WHERE ruta_id = $1
       AND NOT EXISTS (SELECT 1 FROM asignaciones_ruta WHERE ruta_id = $1 AND estado = 'pendiente')`,
      [asignacion.ruta_id]);
  });

  const ahora = new Date();
  const ubicacion = { lat: body.lat ?? null, lng: body.lng ?? null };
  const advertencias = [];

  if (exitosa) {
    await escribirEnMongo('evidencia de entrega', () => coleccion('entregas').insertOne({
      envio_id: envio.envio_id, guia: envio.guia, recibio: body.recibio, firma: body.firma ?? null,
      foto_url: body.foto_url ?? null, ubicacion, ruta_id: asignacion?.ruta_id ?? null, fecha: ahora,
    }), advertencias);
  } else {
    await escribirEnMongo('incidencia', () => coleccion('incidencias').insertOne({
      envio_id: envio.envio_id, guia: envio.guia, tipo: motivo, estado: 'abierta', fecha: ahora,
      seguimiento: [{ fecha: ahora, nota: body.nota ?? 'Incidencia registrada por el repartidor' }],
    }), advertencias);
  }
  await escribirEnMongo('evento de entrega', () => coleccion('eventos_rastreo').insertOne({
    envio_id: envio.envio_id, guia: envio.guia, tipo: exitosa ? 'entregado' : 'intento_fallido', fecha: ahora,
    ubicacion, detalle: exitosa ? { recibio: body.recibio } : { motivo },
  }), advertencias);
  await escribirEnMongo('notificación de entrega', () => coleccion('notificaciones').insertOne({
    cliente_id: envio.cliente_id, envio_id: envio.envio_id, canal: 'sms', leida: false, fecha: ahora,
    mensaje: exitosa
      ? `Tu envío ${envio.guia} fue entregado a ${body.recibio}.`
      : `No pudimos entregar tu envío ${envio.guia} (${motivo}). Te contactaremos.`,
  }), advertencias);

  return { envio_id: envio.envio_id, estado: exitosa ? 'entregado' : 'incidencia', advertencias };
}
