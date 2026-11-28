// Paso 3 — Pagar y facturar. Es el PUNTO CRÍTICO del sistema:
// el pago vive en PostgreSQL y la factura en MySQL, y no existe una transacción
// que abarque los dos gestores. Se resuelve con una compensación (patrón saga):
//
//   1. Postgres: registrar el pago y marcar el envío como pagado (una transacción).
//   2. MySQL: generar la factura, reintentando por si el cluster está en failover.
//      La factura es idempotente (UNIQUE envio_id): un reintento nunca la duplica.
//   3. Si MySQL sigue sin responder: COMPENSAR en Postgres (pago revertido y
//      envío de vuelta a "creado") para no dejar un pago sin factura.
//   4. Mongo: notificar al cliente.
import { consultaMysql } from '../bd/mysql.js';
import { transaccionPg } from '../bd/postgres.js';
import { coleccion } from '../bd/mongo.js';
import { obtenerEnvio } from './envios.js';
import { IVA, redondear } from './costos.js';
import { ErrorHttp, conReintentos, escribirEnMongo, opcion } from '../util.js';

const METODOS = ['efectivo', 'tarjeta', 'transferencia'];

export async function pagarEnvio(envioId, body) {
  const metodo = opcion(body.metodo, METODOS, 'metodo');
  const envio = await obtenerEnvio(envioId);
  if (envio.estado !== 'creado') throw new ErrorHttp(409, `El envío ya está ${envio.estado}`);

  const subtotal = envio.costo;
  const iva = redondear(subtotal * IVA);
  const total = redondear(subtotal + iva);

  // 1. Pago en Postgres
  const pago = await transaccionPg(async tx => {
    const { rowCount } = await tx.query(
      "UPDATE envios SET estado = 'pagado' WHERE envio_id = $1 AND region = $2 AND estado = 'creado'",
      [envio.envio_id, envio.region]);
    if (rowCount === 0) throw new ErrorHttp(409, 'El envío ya fue pagado por otra petición');
    const { rows: [p] } = await tx.query(
      'INSERT INTO pagos (envio_id, region, monto, metodo) VALUES ($1, $2, $3, $4) RETURNING *',
      [envio.envio_id, envio.region, total, metodo]);
    return p;
  });

  // 2. Factura en MySQL, con reintentos
  let factura;
  try {
    factura = await conReintentos(async () => {
      const [fiscal] = await consultaMysql('SELECT * FROM clientes_fiscal WHERE cliente_id = ?', [envio.cliente_id]);
      if (!fiscal) throw new ErrorHttp(422, `El cliente ${envio.cliente_id} no tiene datos fiscales`);
      // Si la factura ya existe (un intento anterior sí llegó), LAST_INSERT_ID devuelve su ID.
      const r = await consultaMysql(
        `INSERT INTO facturas (envio_id, cliente_id, subtotal, iva, total) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE factura_id = LAST_INSERT_ID(factura_id)`,
        [envio.envio_id, envio.cliente_id, subtotal, iva, total]);
      return { factura_id: r.insertId, rfc: fiscal.rfc, razon_social: fiscal.razon_social, subtotal, iva, total };
    });
  } catch (err) {
    // 3. Compensación
    await compensarPago(envio, pago);
    throw new ErrorHttp(err.status ?? 503, `No se pudo generar la factura (${err.message}). El pago ${pago.pago_id} se revirtió.`);
  }

  // 4. Notificación
  const advertencias = [];
  await escribirEnMongo('notificación de pago', () => coleccion('notificaciones').insertOne({
    cliente_id: envio.cliente_id, envio_id: envio.envio_id, canal: 'email',
    mensaje: `Recibimos tu pago de $${total} por la guía ${envio.guia}. Factura ${factura.factura_id}.`,
    leida: false, fecha: new Date(),
  }), advertencias);

  return { pago, factura, advertencias };
}

async function compensarPago(envio, pago) {
  try {
    await conReintentos(() => transaccionPg(async tx => {
      await tx.query("UPDATE pagos SET estado = 'revertido' WHERE pago_id = $1", [pago.pago_id]);
      await tx.query("UPDATE envios SET estado = 'creado' WHERE envio_id = $1 AND region = $2",
        [envio.envio_id, envio.region]);
    }));
  } catch (err) {
    // Caso extremo: también cayó Postgres. Queda registrado para corregirlo a mano.
    throw new ErrorHttp(500, `INCONSISTENCIA: pago ${pago.pago_id} sin factura y sin revertir (${err.message})`);
  }
}
