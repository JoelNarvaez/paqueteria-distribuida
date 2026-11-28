// Utilidades compartidas: errores HTTP, reintentos y validación.

// Error con código HTTP. Es un error "de negocio": nunca se reintenta.
export class ErrorHttp extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

const esperar = ms => new Promise(r => setTimeout(r, ms));

// Reintenta fn ante fallas de infraestructura (nodo caído, failover en curso).
// Espera 1 s, 2 s, 4 s... entre intentos: un failover de Group Replication
// o una promoción de Postgres tarda unos segundos en completarse.
export async function conReintentos(fn, { intentos = 3, esperaMs = 1000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ErrorHttp || i >= intentos) throw err;
      await esperar(esperaMs * 2 ** (i - 1));
    }
  }
}

// Las escrituras en MongoDB van DESPUÉS de confirmar la transacción SQL.
// Si Mongo no responde, la operación principal ya quedó hecha: no se revierte,
// se reporta como advertencia en la respuesta (y queda en la bitácora).
export async function escribirEnMongo(descripcion, fn, advertencias) {
  try {
    await conReintentos(fn, { intentos: 2 });
  } catch (err) {
    advertencias.push(`${descripcion}: ${err.message}`);
  }
}

// --- Validación de entrada -------------------------------------------------
export function entero(valor, campo) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw new ErrorHttp(400, `${campo} debe ser un entero positivo`);
  return n;
}

export function positivo(valor, campo) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) throw new ErrorHttp(400, `${campo} debe ser un número positivo`);
  return n;
}

export function opcion(valor, opciones, campo) {
  if (!opciones.includes(valor)) throw new ErrorHttp(400, `${campo} debe ser uno de: ${opciones.join(', ')}`);
  return valor;
}
