// Escenarios del simulador: cada uno es una secuencia de llamadas a la API que
// imita lo que haría una persona real del negocio.
//
// Entre los cuatro recorren el proceso completo (docs/proyecto.md) y, por lo
// tanto, las 8 tablas de MySQL, las 5 de PostgreSQL y las 5 colecciones de MongoDB:
//
//   nuevoEnvio -> cotizar (MySQL) + crear envío (Postgres) + pagar y facturar
//                 (Postgres + MySQL) + eventos y notificaciones (Mongo)
//   rastreo    -> eventos de tránsito (Mongo)
//   reparto    -> ruta con vehículo y repartidor (MySQL + Postgres) y entrega
//                 con evidencia o incidencia (Mongo)
//   consulta   -> vista completa del envío, que lee los tres gestores a la vez
//
// Ninguno lanza excepciones por un error de la API: devuelven lo que pasó para
// que el simulador lo cuente y siga.

const TIPOS_SERVICIO = ['estandar', 'estandar', 'express', 'dia_siguiente'];
const METODOS_PAGO = ['efectivo', 'tarjeta', 'tarjeta', 'transferencia'];
const MOTIVOS_FALLA = ['destinatario_ausente', 'direccion_incorrecta', 'danio', 'extravio'];
const CIUDADES_PASO = [
  ['Querétaro', 'Querétaro'], ['León', 'Guanajuato'], ['Guadalajara', 'Jalisco'],
  ['Monterrey', 'Nuevo León'], ['Puebla', 'Puebla'], ['Veracruz', 'Veracruz'],
  ['Culiacán', 'Sinaloa'], ['Mérida', 'Yucatán'],
];

const azar = n => Math.floor(Math.random() * n);
const elegir = arr => arr[azar(arr.length)];
const entre = (min, max) => min + Math.random() * (max - min);
const redondear = n => Math.round(n * 100) / 100;

function paquetesAlAzar() {
  return Array.from({ length: Math.random() < 0.75 ? 1 : 2 }, () => ({
    peso_kg: redondear(entre(0.3, 24)),
    largo_cm: 10 + azar(50),
    ancho_cm: 10 + azar(30),
    alto_cm: 5 + azar(25),
    descripcion: elegir(['Ropa', 'Electrónicos', 'Libros', 'Refacciones', 'Documentos', 'Artesanías']),
    valor_declarado: 100 + azar(14900),
  }));
}

// --- 1. Envío nuevo: cotizar, crear y pagar ---------------------------------
export async function nuevoEnvio(api, catalogo, estado) {
  const cliente = elegir(catalogo.clientes);
  const solicitud = {
    cliente_id: cliente.cliente_id,
    dir_origen_id: elegir(cliente.direcciones),
    dir_destino_id: elegir(catalogo.direcciones),
    tipo_servicio: elegir(TIPOS_SERVICIO),
    paquetes: paquetesAlAzar(),
  };

  // Paso 1: el cliente pregunta cuánto cuesta (solo lectura en MySQL).
  await api.cotizar(solicitud);

  // Paso 2: acepta y se crea el envío (transacción en Postgres + evento en Mongo).
  const creado = await api.crearEnvio(solicitud);
  if (!creado.ok) return { escenario: 'nuevoEnvio', ok: false, motivo: creado.error };
  const envio = creado.datos.envio;

  // Paso 3: paga (punto crítico: pago en Postgres + factura en MySQL).
  const pago = await api.pagar(envio.envio_id, { metodo: elegir(METODOS_PAGO) });
  // El envío se "recuerda" solo si quedó pagado: la API no acepta eventos de
  // tránsito en un envío que sigue en "creado" (responde 409).
  if (pago.ok) estado.recordarEnvio(envio.envio_id);
  return {
    escenario: 'nuevoEnvio', ok: pago.ok, envio_id: envio.envio_id,
    motivo: pago.ok ? null : pago.error,
  };
}

// --- 2. Rastreo: eventos de tránsito (solo Mongo) ----------------------------
export async function rastreo(api, catalogo, estado) {
  const envioId = estado.envioAlAzar();
  if (!envioId) return nuevoEnvio(api, catalogo, estado); // todavía no hay envíos que rastrear
  const [ciudad, edo] = elegir(CIUDADES_PASO);
  const r = await api.registrarEvento(envioId, {
    tipo: Math.random() < 0.5 ? 'en_bodega' : 'en_transito',
    ciudad, estado: edo,
    // detalle es libre: cada tipo de evento trae datos distintos
    detalle: { unidad: `UNI-${100 + azar(900)}`, km_restantes: azar(1800) },
  });
  // 409 = otro trabajador ya lo entregó entre una llamada y otra: no es falla.
  if (!r.ok && r.codigo === 409) {
    estado.olvidarEnvio(envioId);
    return { escenario: 'rastreo', ok: true, esperado: true, envio_id: envioId, motivo: r.error };
  }
  return { escenario: 'rastreo', ok: r.ok, envio_id: envioId, motivo: r.ok ? null : r.error };
}

// --- 3. Reparto: armar ruta y entregar --------------------------------------
export async function reparto(api, catalogo, estado) {
  const sucursalId = elegir(catalogo.sucursales);
  const ruta = await api.asignarRuta({ sucursal_id: sucursalId, max_envios: 3 + azar(5) });
  // 409 = esa sucursal no tiene envíos pagados por repartir: es normal, no es falla.
  if (!ruta.ok) {
    return { escenario: 'reparto', ok: ruta.codigo === 409, esperado: ruta.codigo === 409, motivo: ruta.error };
  }

  let entregados = 0;
  for (const envioId of ruta.datos.envios) {
    const exitosa = Math.random() < 0.9;
    const cuerpo = exitosa
      ? { recibio: `Recibió ${elegir(['familiar', 'vecino', 'vigilancia', 'destinatario'])}`,
          lat: redondear(entre(15, 32)), lng: redondear(entre(-117, -87)) }
      : { exitosa: false, motivo: elegir(MOTIVOS_FALLA), nota: 'Registrado por el simulador' };
    const r = await api.entregar(envioId, cuerpo);
    if (r.ok) entregados++;
    // Ya terminó su ciclo: se saca de la lista para no registrarle más eventos.
    estado.olvidarEnvio(envioId);
  }
  return { escenario: 'reparto', ok: true, ruta_id: ruta.datos.ruta.ruta_id, entregados };
}

// --- 4. Consulta: vista completa del envío (los tres gestores) ---------------
export async function consulta(api, catalogo, estado) {
  const envioId = estado.envioAlAzar();
  if (!envioId) return nuevoEnvio(api, catalogo, estado);
  const r = await api.consultarEnvio(envioId);
  return { escenario: 'consulta', ok: r.ok, envio_id: envioId, motivo: r.ok ? null : r.error };
}

// Pesos: proporción con la que se elige cada escenario en el modo "mixto".
// Imitan un día normal: muchas altas y consultas, menos rutas (una ruta mueve
// varios envíos de una sola vez).
export const ESCENARIOS = {
  nuevoEnvio: { fn: nuevoEnvio, peso: 45, descripcion: 'cotizar, crear y pagar un envío' },
  rastreo: { fn: rastreo, peso: 25, descripcion: 'registrar un evento de tránsito' },
  consulta: { fn: consulta, peso: 20, descripcion: 'consultar un envío completo' },
  reparto: { fn: reparto, peso: 10, descripcion: 'armar una ruta y entregar sus envíos' },
};

export function elegirEscenario(nombres = Object.keys(ESCENARIOS)) {
  const total = nombres.reduce((s, n) => s + ESCENARIOS[n].peso, 0);
  let r = Math.random() * total;
  for (const n of nombres) {
    r -= ESCENARIOS[n].peso;
    if (r <= 0) return n;
  }
  return nombres[nombres.length - 1];
}
