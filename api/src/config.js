// Configuración de la API. Todo sale del .env de la raíz; local.env solo cambia direcciones.
import os from 'node:os';

const env = process.env;

function requerida(nombre) {
  if (!env[nombre]) throw new Error(`Falta la variable de entorno ${nombre} (revisa el .env de la raíz)`);
  return env[nombre];
}

export const config = {
  puerto: Number(env.API_PUERTO ?? 8080),
  instancia: os.hostname(), // identifica qué API (PC1 o PC2) atendió, para la bitácora

  // MySQL: siempre por el MySQL Router local, que manda las escrituras al primario vigente.
  mysql: {
    host: env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(env.MYSQL_PUERTO ?? 6446),
    user: requerida('MYSQL_APP_USER'),
    password: requerida('MYSQL_APP_PASSWORD'),
    database: requerida('MYSQL_DATABASE'),
  },

  // PostgreSQL: se revisan todos los nodos y se usa el primario (ver bd/postgres.js).
  // Cada nodo puede llevar puerto propio: "ip" o "ip:puerto".
  postgres: {
    nodos: (env.POSTGRES_HOSTS ?? `${requerida('PC2_IP')},${requerida('PC3_IP')}`).split(',').map(nodo => {
      const [host, puerto] = nodo.trim().split(':');
      return { host, port: Number(puerto ?? env.POSTGRES_PUERTO ?? 5432) };
    }),
    user: requerida('POSTGRES_APP_USER'),
    password: requerida('POSTGRES_APP_PASSWORD'),
    database: requerida('POSTGRES_DB'),
  },

  // MongoDB: el driver recibe los dos mongos y cambia solo si uno cae.
  // Usuario de la app (readWrite solo en la base de la paquetería), igual que en
  // MySQL y PostgreSQL; lo crea scripts/mongo/iniciar-cluster.sh. Si no está
  // definido, se usa el administrador (útil en el entorno local de un solo nodo).
  mongo: {
    uri: `mongodb://${encodeURIComponent(env.MONGO_APP_USER || requerida('MONGO_ROOT_USER'))}` +
      `:${encodeURIComponent(env.MONGO_APP_PASSWORD || requerida('MONGO_ROOT_PASSWORD'))}` +
      `@${env.MONGO_HOSTS ?? `${requerida('PC1_IP')}:27017,${requerida('PC2_IP')}:27017`}/?authSource=admin`,
    database: requerida('MONGO_DATABASE'),
  },
};
