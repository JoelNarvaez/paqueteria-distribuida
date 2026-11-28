// MySQL (datos maestros). La API se conecta al MySQL Router de su misma PC;
// el Router sabe cuál nodo del cluster es el primario y redirige si cambia.
// Si el primario cae, las conexiones abiertas se pierden y el pool abre nuevas
// en la siguiente consulta, ya hacia el nuevo primario.
import mysql from 'mysql2/promise';
import { config } from '../config.js';

export const mysqlPool = mysql.createPool({
  ...config.mysql,
  connectionLimit: 10,
  connectTimeout: 3000,
  enableKeepAlive: true,
  decimalNumbers: true, // DECIMAL como número y no como texto
});

export async function consultaMysql(sql, params = []) {
  const [filas] = await mysqlPool.query(sql, params);
  return filas;
}
