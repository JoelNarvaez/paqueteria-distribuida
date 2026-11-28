// Script de MySQL Shell (JavaScript) que arma el InnoDB Cluster de 3 nodos.
// No se corre directo: lo llama crear-cluster.sh, que le pasa las variables del .env.
//
// InnoDB Cluster = Group Replication + metadatos que MySQL Shell administra.
// Los metadatos son los que permiten que MySQL Router sepa quién es el primario.

function env(nombre) {
  var valor = os.getenv(nombre);
  if (!valor) throw new Error('Falta la variable ' + nombre);
  return valor;
}

var nodos = [env('PC1_IP'), env('PC2_IP'), env('PC3_IP')];
var claveRoot = env('MYSQL_ROOT_PASSWORD');
var admin = { user: env('MYSQL_REPL_USER'), password: env('MYSQL_REPL_PASSWORD') };
var NOMBRE = 'paqueteria';

function titulo(texto) { print('\n==== ' + texto + ' ====\n'); }

// 1. Preparar cada nodo y crear en él la cuenta que administra el cluster.
nodos.forEach(function (ip) {
  titulo('Configurando ' + ip);
  try {
    dba.configureInstance({ host: ip, port: 3306, user: 'root', password: claveRoot },
      { clusterAdmin: admin.user, clusterAdminPassword: admin.password, restart: false });
  } catch (e) {
    // Al volver a correr el script la cuenta ya existe: no es un error real.
    print('Aviso: ' + e.message + '\n');
  }
});

// 2. Crear el cluster en PC1 (queda como primario).
titulo('Creando el cluster en ' + nodos[0]);
shell.connect({ host: nodos[0], port: 3306, user: admin.user, password: admin.password });
var cluster;
try {
  cluster = dba.getCluster(NOMBRE);
  print('El cluster ya existía, se reutiliza.\n');
} catch (e) {
  cluster = dba.createCluster(NOMBRE);
}

// 3. Agregar PC2 y PC3. "clone" copia el primario completo y reemplaza lo que
//    tuviera el nodo nuevo, así no importa qué transacciones locales traía.
nodos.slice(1).forEach(function (ip) {
  titulo('Agregando ' + ip);
  var estado = cluster.status().defaultReplicaSet.topology;
  if (estado[ip + ':3306'] && estado[ip + ':3306'].status === 'ONLINE') {
    print('Ya es miembro del cluster.\n');
    return;
  }
  cluster.addInstance({ host: ip, port: 3306, user: admin.user, password: admin.password },
    { recoveryMethod: 'clone' });
});

titulo('Estado final');
print(JSON.stringify(cluster.status(), null, 2));
