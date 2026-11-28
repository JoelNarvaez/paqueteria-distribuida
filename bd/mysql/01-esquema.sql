-- Esquema MySQL: datos maestros de la paquetería.
-- Se ejecuta UNA sola vez sobre el primario del cluster; Group Replication lo copia a los otros nodos.
-- Group Replication exige InnoDB y llave primaria en todas las tablas.
--
-- Uso: mysql -u root -p paqueteria < 01-esquema.sql

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- Sucursales y su personal
-- -----------------------------------------------------------------------------
CREATE TABLE sucursales (
  sucursal_id  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  nombre       VARCHAR(80)  NOT NULL,
  ciudad       VARCHAR(60)  NOT NULL,
  estado       VARCHAR(40)  NOT NULL,
  region       ENUM('norte','bajio','centro','sur') NOT NULL,
  PRIMARY KEY (sucursal_id),
  KEY idx_sucursales_region (region)
) ENGINE=InnoDB;

CREATE TABLE empleados (
  empleado_id  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  sucursal_id  INT UNSIGNED NOT NULL,
  nombre       VARCHAR(100) NOT NULL,
  puesto       ENUM('repartidor','almacenista','cajero','gerente') NOT NULL,
  activo       BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (empleado_id),
  KEY idx_empleados_sucursal_puesto (sucursal_id, puesto),
  CONSTRAINT fk_empleados_sucursal FOREIGN KEY (sucursal_id) REFERENCES sucursales (sucursal_id)
) ENGINE=InnoDB;

CREATE TABLE vehiculos (
  vehiculo_id  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  sucursal_id  INT UNSIGNED NOT NULL,
  placas       VARCHAR(10)  NOT NULL,
  tipo         ENUM('motocicleta','camioneta','camion') NOT NULL,
  capacidad_kg DECIMAL(8,2) NOT NULL,
  PRIMARY KEY (vehiculo_id),
  UNIQUE KEY uq_vehiculos_placas (placas),
  KEY idx_vehiculos_sucursal (sucursal_id),
  CONSTRAINT fk_vehiculos_sucursal FOREIGN KEY (sucursal_id) REFERENCES sucursales (sucursal_id)
) ENGINE=InnoDB;

-- -----------------------------------------------------------------------------
-- Clientes: FRAGMENTACIÓN VERTICAL
-- La entidad "cliente" se parte en dos fragmentos unidos por cliente_id,
-- según la frecuencia con que se consultan sus atributos:
--   * clientes_contacto -> se lee en cada envío (cotizar, notificar)
--   * clientes_fiscal   -> solo se lee al facturar
-- Reconstrucción de la entidad completa: ver la vista clientes al final.
-- -----------------------------------------------------------------------------
CREATE TABLE clientes_contacto (
  cliente_id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
  nombre         VARCHAR(100) NOT NULL,
  telefono       VARCHAR(15)  NOT NULL,
  email          VARCHAR(120) NOT NULL,
  fecha_registro DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (cliente_id),
  UNIQUE KEY uq_clientes_email (email)
) ENGINE=InnoDB;

CREATE TABLE clientes_fiscal (
  cliente_id     INT UNSIGNED NOT NULL,
  rfc            VARCHAR(13)  NOT NULL,
  razon_social   VARCHAR(150) NOT NULL,
  regimen_fiscal CHAR(3)      NOT NULL,   -- clave del catálogo SAT (601, 605, 612, 626...)
  cp_fiscal      CHAR(5)      NOT NULL,
  uso_cfdi       CHAR(4)      NOT NULL,   -- G01, G03, S01...
  PRIMARY KEY (cliente_id),
  UNIQUE KEY uq_clientes_rfc (rfc),
  CONSTRAINT fk_fiscal_contacto FOREIGN KEY (cliente_id) REFERENCES clientes_contacto (cliente_id)
    ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE direcciones (
  direccion_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  cliente_id   INT UNSIGNED NOT NULL,
  calle        VARCHAR(120) NOT NULL,
  colonia      VARCHAR(80)  NOT NULL,
  ciudad       VARCHAR(60)  NOT NULL,
  estado       VARCHAR(40)  NOT NULL,
  cp           CHAR(5)      NOT NULL,
  region       ENUM('norte','bajio','centro','sur') NOT NULL,
  PRIMARY KEY (direccion_id),
  KEY idx_direcciones_cliente (cliente_id),
  CONSTRAINT fk_direcciones_cliente FOREIGN KEY (cliente_id) REFERENCES clientes_contacto (cliente_id)
) ENGINE=InnoDB;

-- -----------------------------------------------------------------------------
-- Tarifas y facturación
-- -----------------------------------------------------------------------------
CREATE TABLE tarifas (
  tarifa_id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tipo_servicio ENUM('estandar','express','dia_siguiente') NOT NULL,
  peso_min      DECIMAL(8,2) NOT NULL,
  peso_max      DECIMAL(8,2) NOT NULL,
  precio_base   DECIMAL(10,2) NOT NULL,
  precio_kg     DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (tarifa_id),
  KEY idx_tarifas_servicio_peso (tipo_servicio, peso_min, peso_max)
) ENGINE=InnoDB;

-- envio_id vive en PostgreSQL: aquí solo se guarda el ID, sin llave foránea.
-- El UNIQUE sobre envio_id hace idempotente la facturación: si la API reintenta
-- después de una caída, no se duplica la factura.
CREATE TABLE facturas (
  factura_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  envio_id   BIGINT UNSIGNED NOT NULL,
  cliente_id INT UNSIGNED NOT NULL,
  subtotal   DECIMAL(10,2) NOT NULL,
  iva        DECIMAL(10,2) NOT NULL,
  total      DECIMAL(10,2) NOT NULL,
  fecha      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (factura_id),
  UNIQUE KEY uq_facturas_envio (envio_id),
  KEY idx_facturas_cliente (cliente_id),
  CONSTRAINT fk_facturas_cliente FOREIGN KEY (cliente_id) REFERENCES clientes_fiscal (cliente_id)
) ENGINE=InnoDB;

-- Reconstrucción de la entidad original a partir de sus dos fragmentos verticales.
CREATE VIEW clientes AS
SELECT c.cliente_id, c.nombre, c.telefono, c.email, c.fecha_registro,
       f.rfc, f.razon_social, f.regimen_fiscal, f.cp_fiscal, f.uso_cfdi
FROM clientes_contacto c
LEFT JOIN clientes_fiscal f ON f.cliente_id = c.cliente_id;
