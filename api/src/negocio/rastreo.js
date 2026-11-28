// Paso 5 — Rastreo. Eventos de tránsito conforme avanza el paquete (solo Mongo).
// "recolectado", "en_reparto", "entregado" e "intento_fallido" los generan sus propios pasos.
import { coleccion } from '../bd/mongo.js';
import { obtenerEnvio } from './envios.js';
import { ErrorHttp, opcion } from '../util.js';

const TIPOS = ['en_bodega', 'en_transito'];

export async function registrarEvento(envioId, body) {
  const tipo = opcion(body.tipo, TIPOS, 'tipo');
  const envio = await obtenerEnvio(envioId);
  if (['creado', 'entregado'].includes(envio.estado)) {
    throw new ErrorHttp(409, `No se registran eventos de tránsito en un envío ${envio.estado}`);
  }

  const evento = {
    envio_id: envio.envio_id, guia: envio.guia, tipo, fecha: new Date(),
    ubicacion: { ciudad: body.ciudad ?? null, estado: body.estado ?? null },
    detalle: body.detalle ?? {}, // estructura libre: cada tipo de evento trae datos distintos
  };
  await coleccion('eventos_rastreo').insertOne(evento);
  return evento;
}
