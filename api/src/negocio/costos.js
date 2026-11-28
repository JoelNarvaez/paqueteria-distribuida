// Cálculo del costo de un envío. Función pura: la usan la API (cotizar/crear envío)
// y el generador de datos, para que ambos cobren igual.

export const IVA = 0.16;
const DIVISOR_VOLUMETRICO = 5000; // estándar de paqueterías: cm³ / 5000 = kg

// Se cobra el mayor entre el peso real y el volumétrico de cada paquete.
export function pesoFacturable(paquetes) {
  const total = paquetes.reduce((suma, p) => {
    const volumetrico = (p.largo_cm * p.ancho_cm * p.alto_cm) / DIVISOR_VOLUMETRICO;
    return suma + Math.max(Number(p.peso_kg), volumetrico);
  }, 0);
  return redondear(total);
}

// tarifas: filas de la tabla tarifas (MySQL). Devuelve null si ningún rango cubre el peso.
export function calcularCosto(tarifas, tipoServicio, paquetes) {
  const peso = pesoFacturable(paquetes);
  const tarifa = tarifas.find(t =>
    t.tipo_servicio === tipoServicio && peso > Number(t.peso_min) && peso <= Number(t.peso_max));
  if (!tarifa) return null;

  const subtotal = redondear(Number(tarifa.precio_base) + Number(tarifa.precio_kg) * peso);
  const iva = redondear(subtotal * IVA);
  return { tarifa_id: tarifa.tarifa_id, peso_facturable: peso, subtotal, iva, total: redondear(subtotal + iva) };
}

// Días hábiles aproximados que promete cada servicio.
export const DIAS_ENTREGA = { estandar: 5, express: 2, dia_siguiente: 1 };

export function redondear(n) {
  return Math.round(n * 100) / 100;
}
