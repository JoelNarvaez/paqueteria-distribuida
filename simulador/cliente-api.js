// Cliente HTTP del simulador.
//
// Usa fetch (ya viene en Node 22, sin dependencias) y mide CADA llamada.
// Un error no se lanza: se devuelve como resultado. El simulador tiene que
// seguir corriendo justo cuando la API responde 503 porque un gestor se cayó,
// que es el momento interesante de las pruebas de fallas.

export class ClienteApi {
  constructor({ url, timeoutMs = 15000, alRegistrar = () => {} }) {
    this.url = url.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.alRegistrar = alRegistrar;
  }

  async peticion(metodo, ruta, cuerpo, { servicio = `${metodo} ${ruta}` } = {}) {
    const inicio = performance.now();
    let respuesta = { ok: false, codigo: 0, datos: null, error: null };

    try {
      const r = await fetch(`${this.url}${ruta}`, {
        method: metodo,
        headers: cuerpo ? { 'Content-Type': 'application/json' } : undefined,
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const texto = await r.text();
      let datos = null;
      try { datos = texto ? JSON.parse(texto) : null; } catch { datos = { crudo: texto.slice(0, 200) }; }
      respuesta = { ok: r.ok, codigo: r.status, datos, error: r.ok ? null : (datos?.error ?? `HTTP ${r.status}`) };
    } catch (err) {
      // La API no respondió: se cayó la PC donde corre, o se agotó el tiempo
      // mientras reintentaba contra un gestor caído.
      respuesta = { ok: false, codigo: 0, datos: null, error: err.name === 'TimeoutError' ? 'tiempo agotado' : err.message };
    }

    const ms = performance.now() - inicio;
    this.alRegistrar({ servicio, codigo: respuesta.codigo, ok: respuesta.ok, ms, error: respuesta.error });
    return { ...respuesta, ms };
  }

  // Atajos, con el nombre del servicio igual al de las métricas de la API,
  // para poder comparar lo que mide el simulador con lo que grafica Grafana.
  cotizar(cuerpo) { return this.peticion('POST', '/api/cotizaciones', cuerpo, { servicio: 'POST /api/cotizaciones' }); }
  crearEnvio(cuerpo) { return this.peticion('POST', '/api/envios', cuerpo, { servicio: 'POST /api/envios' }); }
  pagar(id, cuerpo) { return this.peticion('POST', `/api/envios/${id}/pago`, cuerpo, { servicio: 'POST /api/envios/:id/pago' }); }
  registrarEvento(id, cuerpo) { return this.peticion('POST', `/api/envios/${id}/eventos`, cuerpo, { servicio: 'POST /api/envios/:id/eventos' }); }
  asignarRuta(cuerpo) { return this.peticion('POST', '/api/rutas', cuerpo, { servicio: 'POST /api/rutas' }); }
  entregar(id, cuerpo) { return this.peticion('POST', `/api/envios/${id}/entrega`, cuerpo, { servicio: 'POST /api/envios/:id/entrega' }); }
  consultarEnvio(id) { return this.peticion('GET', `/api/envios/${id}`, null, { servicio: 'GET /api/envios/:id' }); }
  salud() { return this.peticion('GET', '/salud', null, { servicio: 'GET /salud' }); }
}
