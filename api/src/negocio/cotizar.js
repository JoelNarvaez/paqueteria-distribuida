// Paso 1 — Cotizar. Solo lectura en MySQL: cliente, direcciones y tarifas.
import { consultaMysql } from '../bd/mysql.js';
import { calcularCosto } from './costos.js';
import { ErrorHttp, entero, positivo, opcion } from '../util.js';

export const TIPOS_SERVICIO = ['estandar', 'express', 'dia_siguiente'];

export function validarSolicitud(body) {
  const paquetes = body.paquetes;
  if (!Array.isArray(paquetes) || paquetes.length === 0 || paquetes.length > 10) {
    throw new ErrorHttp(400, 'paquetes debe ser una lista de 1 a 10 paquetes');
  }
  return {
    cliente_id: entero(body.cliente_id, 'cliente_id'),
    dir_origen_id: entero(body.dir_origen_id, 'dir_origen_id'),
    dir_destino_id: entero(body.dir_destino_id, 'dir_destino_id'),
    tipo_servicio: opcion(body.tipo_servicio, TIPOS_SERVICIO, 'tipo_servicio'),
    paquetes: paquetes.map((p, i) => ({
      peso_kg: positivo(p.peso_kg, `paquetes[${i}].peso_kg`),
      largo_cm: positivo(p.largo_cm, `paquetes[${i}].largo_cm`),
      ancho_cm: positivo(p.ancho_cm, `paquetes[${i}].ancho_cm`),
      alto_cm: positivo(p.alto_cm, `paquetes[${i}].alto_cm`),
      descripcion: String(p.descripcion ?? 'Sin descripción').slice(0, 120),
      valor_declarado: Number(p.valor_declarado ?? 0),
    })),
  };
}

export async function cotizar(body) {
  const s = validarSolicitud(body);

  const [clientes, direcciones, tarifas] = await Promise.all([
    consultaMysql('SELECT cliente_id, nombre, telefono, email FROM clientes_contacto WHERE cliente_id = ?', [s.cliente_id]),
    consultaMysql('SELECT * FROM direcciones WHERE direccion_id IN (?, ?)', [s.dir_origen_id, s.dir_destino_id]),
    consultaMysql('SELECT * FROM tarifas WHERE tipo_servicio = ?', [s.tipo_servicio]),
  ]);

  const cliente = clientes[0];
  const origen = direcciones.find(d => d.direccion_id === s.dir_origen_id);
  const destino = direcciones.find(d => d.direccion_id === s.dir_destino_id);
  if (!cliente) throw new ErrorHttp(404, `No existe el cliente ${s.cliente_id}`);
  if (!origen || origen.cliente_id !== s.cliente_id) {
    throw new ErrorHttp(422, 'La dirección de origen no existe o no pertenece al cliente');
  }
  if (!destino) throw new ErrorHttp(404, `No existe la dirección ${s.dir_destino_id}`);

  const costo = calcularCosto(tarifas, s.tipo_servicio, s.paquetes);
  if (!costo) throw new ErrorHttp(422, `No hay tarifa ${s.tipo_servicio} para ese peso`);

  return { solicitud: s, cliente, origen, destino, ...costo };
}
