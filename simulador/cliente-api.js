// Cliente HTTP del simulador.
//
// Usa fetch (ya viene en Node 22, sin dependencias) y mide CADA llamada.
// Un error no se lanza: se devuelve como resultado. El simulador tiene que
// seguir corriendo justo cuando la API responde 503 porque un gestor se cayó,
// que es el momento interesante de las pruebas de fallas.
//
// Recibe una o varias URLs de la API (PC1 y PC2). Usa la primera y, si deja de
// poder conectarse, cambia a la siguiente: así, al tumbar PC1 en la demo, la
// carga sigue llegando a la API de respaldo de PC2.
// - Conexión rechazada o equipo inalcanzable: la petición no llegó a la API,
//   así que se repite en la otra sin riesgo.
// - Tiempo agotado: la petición pudo haberse guardado (un POST de envío o de
//   pago), así que NO se repite para no duplicarla; solo las siguientes van a
//   la otra API.

export class ClienteApi {
  constructor({ urls, timeoutMs = 15000, alRegistrar = () => {}, alCambiarApi = () => {} }) {
    this.urls = (Array.isArray(urls) ? urls : [urls]).map(u => u.replace(/\/$/, ''));
    this.actual = 0;
    this.timeoutMs = timeoutMs;
    this.alRegistrar = alRegistrar;
    this.alCambiarApi = alCambiarApi;
  }

  get url() { return this.urls[this.actual]; }

  // Pasa a la siguiente API. Si varias peticiones en paralelo fallan contra la
  // misma, solo la primera hace el cambio (las demás ya ven la nueva).
  cambiarApi(desde) {
    if (this.urls.length < 2 || this.actual !== desde) return;
    this.actual = (this.actual + 1) % this.urls.length;
    this.alCambiarApi(this.urls[desde], this.url);
  }

  async peticion(metodo, ruta, cuerpo, { servicio = `${metodo} ${ruta}` } = {}) {
    const inicio = performance.now();
    let respuesta;

    // Un intento por API como máximo: si todas están caídas, se reporta el error.
    for (let intento = 0; intento < this.urls.length; intento++) {
      const indice = this.actual;
      respuesta = await this.llamar(this.urls[indice], metodo, ruta, cuerpo);
      if (!respuesta.sinConexion && !respuesta.tiempoAgotado) break;
      this.cambiarApi(indice);
      if (respuesta.tiempoAgotado) break;
    }

    const ms = performance.now() - inicio;
    const { codigo, ok, error } = respuesta;
    this.alRegistrar({ servicio, codigo, ok, ms, error });
    return { ok, codigo, datos: respuesta.datos, error, ms };
  }

  async llamar(url, metodo, ruta, cuerpo) {
    try {
      const r = await fetch(`${url}${ruta}`, {
        method: metodo,
        headers: cuerpo ? { 'Content-Type': 'application/json' } : undefined,
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const texto = await r.text();
      let datos = null;
      try { datos = texto ? JSON.parse(texto) : null; } catch { datos = { crudo: texto.slice(0, 200) }; }
      return { ok: r.ok, codigo: r.status, datos, error: r.ok ? null : (datos?.error ?? `HTTP ${r.status}`) };
    } catch (err) {
      // La API no respondió: se cayó la PC donde corre, o se agotó el tiempo
      // mientras reintentaba contra un gestor caído.
      const tiempoAgotado = err.name === 'TimeoutError';
      return {
        ok: false, codigo: 0, datos: null,
        error: tiempoAgotado ? 'tiempo agotado' : (err.cause?.code ?? err.message),
        tiempoAgotado, sinConexion: !tiempoAgotado,
      };
    }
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
