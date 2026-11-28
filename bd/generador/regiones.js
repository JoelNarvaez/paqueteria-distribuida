// Estados de la República agrupados en las 4 regiones que definen la
// fragmentación horizontal de envios (ver docs/modelo-datos.md).
// cp: primeros dos dígitos de los códigos postales del estado.

export const ESTADOS = [
  // Norte
  { estado: 'Baja California', region: 'norte', cp: '21', ciudades: ['Tijuana', 'Mexicali', 'Ensenada'] },
  { estado: 'Baja California Sur', region: 'norte', cp: '23', ciudades: ['La Paz', 'Los Cabos'] },
  { estado: 'Sonora', region: 'norte', cp: '83', ciudades: ['Hermosillo', 'Ciudad Obregón', 'Nogales'] },
  { estado: 'Chihuahua', region: 'norte', cp: '31', ciudades: ['Chihuahua', 'Ciudad Juárez'] },
  { estado: 'Coahuila', region: 'norte', cp: '25', ciudades: ['Saltillo', 'Torreón', 'Monclova'] },
  { estado: 'Nuevo León', region: 'norte', cp: '64', ciudades: ['Monterrey', 'San Nicolás de los Garza', 'Apodaca'] },
  { estado: 'Tamaulipas', region: 'norte', cp: '87', ciudades: ['Reynosa', 'Tampico', 'Ciudad Victoria'] },
  { estado: 'Sinaloa', region: 'norte', cp: '80', ciudades: ['Culiacán', 'Mazatlán', 'Los Mochis'] },
  { estado: 'Durango', region: 'norte', cp: '34', ciudades: ['Durango', 'Gómez Palacio'] },
  // Bajío
  { estado: 'Aguascalientes', region: 'bajio', cp: '20', ciudades: ['Aguascalientes', 'Jesús María', 'Calvillo'] },
  { estado: 'Guanajuato', region: 'bajio', cp: '36', ciudades: ['León', 'Irapuato', 'Celaya', 'Guanajuato'] },
  { estado: 'Querétaro', region: 'bajio', cp: '76', ciudades: ['Querétaro', 'San Juan del Río'] },
  { estado: 'Jalisco', region: 'bajio', cp: '44', ciudades: ['Guadalajara', 'Zapopan', 'Tlaquepaque', 'Puerto Vallarta'] },
  { estado: 'San Luis Potosí', region: 'bajio', cp: '78', ciudades: ['San Luis Potosí', 'Ciudad Valles'] },
  { estado: 'Zacatecas', region: 'bajio', cp: '98', ciudades: ['Zacatecas', 'Fresnillo'] },
  { estado: 'Michoacán', region: 'bajio', cp: '58', ciudades: ['Morelia', 'Uruapan', 'Zamora'] },
  { estado: 'Nayarit', region: 'bajio', cp: '63', ciudades: ['Tepic', 'Bahía de Banderas'] },
  { estado: 'Colima', region: 'bajio', cp: '28', ciudades: ['Colima', 'Manzanillo'] },
  // Centro
  { estado: 'Ciudad de México', region: 'centro', cp: '06', ciudades: ['Cuauhtémoc', 'Benito Juárez', 'Coyoacán', 'Iztapalapa', 'Miguel Hidalgo'] },
  { estado: 'Estado de México', region: 'centro', cp: '50', ciudades: ['Toluca', 'Naucalpan', 'Ecatepec', 'Tlalnepantla'] },
  { estado: 'Hidalgo', region: 'centro', cp: '42', ciudades: ['Pachuca', 'Tulancingo'] },
  { estado: 'Morelos', region: 'centro', cp: '62', ciudades: ['Cuernavaca', 'Cuautla'] },
  { estado: 'Puebla', region: 'centro', cp: '72', ciudades: ['Puebla', 'Tehuacán', 'Cholula'] },
  { estado: 'Tlaxcala', region: 'centro', cp: '90', ciudades: ['Tlaxcala', 'Apizaco'] },
  // Sur
  { estado: 'Guerrero', region: 'sur', cp: '39', ciudades: ['Acapulco', 'Chilpancingo'] },
  { estado: 'Oaxaca', region: 'sur', cp: '68', ciudades: ['Oaxaca', 'Salina Cruz'] },
  { estado: 'Chiapas', region: 'sur', cp: '29', ciudades: ['Tuxtla Gutiérrez', 'Tapachula'] },
  { estado: 'Veracruz', region: 'sur', cp: '91', ciudades: ['Veracruz', 'Xalapa', 'Coatzacoalcos'] },
  { estado: 'Tabasco', region: 'sur', cp: '86', ciudades: ['Villahermosa', 'Cárdenas'] },
  { estado: 'Campeche', region: 'sur', cp: '24', ciudades: ['Campeche', 'Ciudad del Carmen'] },
  { estado: 'Yucatán', region: 'sur', cp: '97', ciudades: ['Mérida', 'Valladolid'] },
  { estado: 'Quintana Roo', region: 'sur', cp: '77', ciudades: ['Cancún', 'Chetumal', 'Playa del Carmen'] },
];

// 30 sucursales: las ciudades con más movimiento de cada región.
export const SUCURSALES = [
  ['Tijuana', 'Baja California'], ['Mexicali', 'Baja California'], ['Hermosillo', 'Sonora'],
  ['Chihuahua', 'Chihuahua'], ['Ciudad Juárez', 'Chihuahua'], ['Saltillo', 'Coahuila'],
  ['Monterrey', 'Nuevo León'], ['Reynosa', 'Tamaulipas'], ['Culiacán', 'Sinaloa'],
  ['Aguascalientes', 'Aguascalientes'], ['León', 'Guanajuato'], ['Celaya', 'Guanajuato'],
  ['Querétaro', 'Querétaro'], ['Guadalajara', 'Jalisco'], ['Zapopan', 'Jalisco'],
  ['San Luis Potosí', 'San Luis Potosí'], ['Morelia', 'Michoacán'], ['Zacatecas', 'Zacatecas'],
  ['Cuauhtémoc', 'Ciudad de México'], ['Iztapalapa', 'Ciudad de México'], ['Toluca', 'Estado de México'],
  ['Naucalpan', 'Estado de México'], ['Puebla', 'Puebla'], ['Pachuca', 'Hidalgo'],
  ['Veracruz', 'Veracruz'], ['Mérida', 'Yucatán'], ['Cancún', 'Quintana Roo'],
  ['Villahermosa', 'Tabasco'], ['Oaxaca', 'Oaxaca'], ['Tuxtla Gutiérrez', 'Chiapas'],
].map(([ciudad, estado]) => ({ ciudad, estado, region: ESTADOS.find(e => e.estado === estado).region }));
