// Número de guía: prefijo de la región + envio_id con ceros, p. ej. BAJ-0000001234.
// El prefijo garantiza que la guía no se repita entre particiones de envios.

const PREFIJO = { norte: 'NTE', bajio: 'BAJ', centro: 'CEN', sur: 'SUR' };

export function generarGuia(envioId, region) {
  return `${PREFIJO[region]}-${String(envioId).padStart(10, '0')}`;
}
