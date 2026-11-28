-- Esquema PostgreSQL: operación transaccional de la paquetería.
-- Se ejecuta solo en el primario; el standby lo recibe por Streaming Replication.
-- cliente_id, direcciones, sucursal, vehículo y repartidor viven en MySQL:
-- aquí solo se guardan sus IDs, sin llave foránea (las bases no se conectan entre sí).
--
-- Uso: psql -U postgres -d paqueteria -f 01-esquema.sql

-- -----------------------------------------------------------------------------
-- Envíos: FRAGMENTACIÓN HORIZONTAL por región
-- Cada centro regional opera y consulta casi solo sus propios envíos, así que
-- la tabla se parte por la región de la sucursal de origen (PARTITION BY LIST).
-- La llave primaria de una tabla particionada debe incluir la columna de
-- partición, por eso es (envio_id, region) y las tablas hijas también guardan region.
-- -----------------------------------------------------------------------------
CREATE SEQUENCE envios_envio_id_seq AS BIGINT;

CREATE TABLE envios (
  envio_id               BIGINT NOT NULL DEFAULT nextval('envios_envio_id_seq'),
  region                 VARCHAR(6) NOT NULL CHECK (region IN ('norte','bajio','centro','sur')),
  guia                   VARCHAR(16) NOT NULL,
  cliente_id             INT NOT NULL,
  dir_origen_id          INT NOT NULL,
  dir_destino_id         INT NOT NULL,
  sucursal_origen_id     INT NOT NULL,
  tipo_servicio          VARCHAR(13) NOT NULL CHECK (tipo_servicio IN ('estandar','express','dia_siguiente')),
  estado                 VARCHAR(10) NOT NULL DEFAULT 'creado'
                         CHECK (estado IN ('creado','pagado','en_ruta','entregado','incidencia')),
  costo                  NUMERIC(10,2) NOT NULL CHECK (costo >= 0),
  fecha_creacion         TIMESTAMPTZ NOT NULL DEFAULT now(),
  fecha_entrega_estimada DATE NOT NULL,
  PRIMARY KEY (envio_id, region),
  -- Un índice único en tabla particionada también debe incluir la región.
  -- La guía lleva el prefijo de su región (NTE-, BAJ-, CEN-, SUR-), así que no se repite entre fragmentos.
  UNIQUE (guia, region)
) PARTITION BY LIST (region);

ALTER SEQUENCE envios_envio_id_seq OWNED BY envios.envio_id;

CREATE TABLE envios_norte  PARTITION OF envios FOR VALUES IN ('norte');
CREATE TABLE envios_bajio  PARTITION OF envios FOR VALUES IN ('bajio');
CREATE TABLE envios_centro PARTITION OF envios FOR VALUES IN ('centro');
CREATE TABLE envios_sur    PARTITION OF envios FOR VALUES IN ('sur');

-- Se crean en la tabla padre y PostgreSQL los replica en cada partición.
CREATE INDEX idx_envios_cliente ON envios (cliente_id);
CREATE INDEX idx_envios_estado_sucursal ON envios (estado, sucursal_origen_id);

-- -----------------------------------------------------------------------------
-- Paquetes y pagos
-- -----------------------------------------------------------------------------
CREATE TABLE paquetes (
  paquete_id      BIGSERIAL PRIMARY KEY,
  envio_id        BIGINT NOT NULL,
  region          VARCHAR(6) NOT NULL,
  peso_kg         NUMERIC(8,2) NOT NULL CHECK (peso_kg > 0),
  largo_cm        NUMERIC(6,1) NOT NULL CHECK (largo_cm > 0),
  ancho_cm        NUMERIC(6,1) NOT NULL CHECK (ancho_cm > 0),
  alto_cm         NUMERIC(6,1) NOT NULL CHECK (alto_cm > 0),
  descripcion     VARCHAR(120) NOT NULL,
  valor_declarado NUMERIC(10,2) NOT NULL DEFAULT 0,
  FOREIGN KEY (envio_id, region) REFERENCES envios (envio_id, region)
);
CREATE INDEX idx_paquetes_envio ON paquetes (envio_id, region);

CREATE TABLE pagos (
  pago_id  BIGSERIAL PRIMARY KEY,
  envio_id BIGINT NOT NULL,
  region   VARCHAR(6) NOT NULL,
  monto    NUMERIC(10,2) NOT NULL CHECK (monto >= 0),
  metodo   VARCHAR(13) NOT NULL CHECK (metodo IN ('efectivo','tarjeta','transferencia')),
  -- 'revertido' = pago compensado porque no se pudo generar la factura en MySQL.
  estado   VARCHAR(9) NOT NULL DEFAULT 'aprobado' CHECK (estado IN ('aprobado','revertido')),
  fecha    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (envio_id, region) REFERENCES envios (envio_id, region)
);
CREATE INDEX idx_pagos_envio ON pagos (envio_id, region);
-- Un envío no puede tener dos pagos aprobados.
CREATE UNIQUE INDEX uq_pagos_aprobado ON pagos (envio_id, region) WHERE estado = 'aprobado';

-- -----------------------------------------------------------------------------
-- Rutas de reparto
-- -----------------------------------------------------------------------------
CREATE TABLE rutas (
  ruta_id       BIGSERIAL PRIMARY KEY,
  sucursal_id   INT NOT NULL,
  vehiculo_id   INT NOT NULL,
  repartidor_id INT NOT NULL,   -- empleados.empleado_id en MySQL
  fecha         DATE NOT NULL DEFAULT current_date,
  estado        VARCHAR(9) NOT NULL DEFAULT 'planeada' CHECK (estado IN ('planeada','en_curso','terminada'))
);
CREATE INDEX idx_rutas_sucursal_fecha ON rutas (sucursal_id, fecha);

CREATE TABLE asignaciones_ruta (
  ruta_id       BIGINT NOT NULL REFERENCES rutas (ruta_id),
  envio_id      BIGINT NOT NULL,
  region        VARCHAR(6) NOT NULL,
  orden_entrega SMALLINT NOT NULL CHECK (orden_entrega > 0),
  estado        VARCHAR(9) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','entregado','fallido')),
  PRIMARY KEY (ruta_id, envio_id, region),
  FOREIGN KEY (envio_id, region) REFERENCES envios (envio_id, region)
);
CREATE INDEX idx_asignaciones_envio ON asignaciones_ruta (envio_id, region);
