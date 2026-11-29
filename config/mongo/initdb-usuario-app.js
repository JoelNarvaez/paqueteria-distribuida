// Crea el usuario de la aplicación en el MongoDB del entorno LOCAL
// (despliegue/local/docker-compose.yml, un solo nodo sin replica set).
//
// La imagen oficial ejecuta los archivos de /docker-entrypoint-initdb.d la
// primera vez que arranca, ya autenticada como el usuario root.
// En el cluster de las 3 PCs este usuario lo crea scripts/mongo/iniciar-cluster.sh.

const usuario = process.env.MONGO_APP_USER;
const clave = process.env.MONGO_APP_PASSWORD;
const base = process.env.MONGO_DATABASE || 'paqueteria';

if (!usuario || !clave) {
  print('[initdb] MONGO_APP_USER/MONGO_APP_PASSWORD sin definir: la API usará el usuario root.');
} else {
  const admin = db.getSiblingDB('admin');
  if (admin.getUser(usuario)) {
    print(`[initdb] el usuario ${usuario} ya existía`);
  } else {
    admin.createUser({ user: usuario, pwd: clave, roles: [{ role: 'readWrite', db: base }] });
    print(`[initdb] usuario ${usuario} creado con readWrite en ${base}`);
  }
}
