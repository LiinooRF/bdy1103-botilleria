// datos.js
// el mismo negocio en las dos bases: Oracle (tablas) y MongoDB (documentos)
// los valores son los que deja el script castana-examen.sql y los JSON entregados
// (ventas, detalles y fechas consultados a la base despues de correr el script)

var oracle = {
  categoria: [
    { id: 1, nombre: "Cerveza", requiere_mayor_edad: "sí" },
    { id: 2, nombre: "Vino", requiere_mayor_edad: "sí" },
    { id: 3, nombre: "Destilado", requiere_mayor_edad: "sí" },
    { id: 4, nombre: "Bebida", requiere_mayor_edad: "no" }
  ],
  proveedor: [
    { id: 1, nombre: "Distribuidora Andina", rut: "96.100.200-1", telefono: "223456789" },
    { id: 2, nombre: "Vinos del Valle", rut: "77.450.900-K", telefono: "227778888" },
    { id: 3, nombre: "Comercial El Roble", rut: "81.220.330-5", telefono: "229991111" }
  ],
  producto: [
    { id: 1, nombre: "Cerveza Cristal", id_categoria: 1, id_proveedor: 1, precio_venta: 1500, stock_actual: 60, stock_minimo: 20 },
    { id: 2, nombre: "Cerveza Corona", id_categoria: 1, id_proveedor: 1, precio_venta: 2200, stock_actual: 25, stock_minimo: 20 },
    { id: 3, nombre: "Cerveza Kunstmann", id_categoria: 1, id_proveedor: 1, precio_venta: 2800, stock_actual: 8, stock_minimo: 12 },
    { id: 4, nombre: "Vino Casillero", id_categoria: 2, id_proveedor: 2, precio_venta: 5990, stock_actual: 30, stock_minimo: 10 },
    { id: 5, nombre: "Vino Gato Blanco", id_categoria: 2, id_proveedor: 2, precio_venta: 3490, stock_actual: 6, stock_minimo: 10 },
    { id: 6, nombre: "Pisco Alto Carmen", id_categoria: 3, id_proveedor: 3, precio_venta: 8990, stock_actual: 20, stock_minimo: 6 },
    { id: 7, nombre: "Whisky Johnnie Red", id_categoria: 3, id_proveedor: 3, precio_venta: 15990, stock_actual: 9, stock_minimo: 5 },
    { id: 8, nombre: "Ron Havana Club", id_categoria: 3, id_proveedor: 3, precio_venta: 12990, stock_actual: 4, stock_minimo: 6 },
    { id: 9, nombre: "Coca Cola 1.5L", id_categoria: 4, id_proveedor: 1, precio_venta: 1990, stock_actual: 45, stock_minimo: 15 }
  ]
};

// coleccion proveedores de botilleria_db (el _id se guarda como texto)
var mongo = [
  {
    "_id": "6afe15295e5c61820e027a1b",
    "id_proveedor": 1,
    "rut": "96.100.200-1",
    "nombre": "Distribuidora Andina",
    "telefono": "223456789",
    "productos": [
      { "id_producto": 1, "nombre": "Cerveza Cristal", "id_categoria": 1, "precio_venta": 1500, "stock_actual": 60, "stock_minimo": 20, "caracteristicas": { "tipo": "Lager", "envase": "Lata" } },
      { "id_producto": 2, "nombre": "Cerveza Corona", "id_categoria": 1, "precio_venta": 2200, "stock_actual": 25, "stock_minimo": 20, "caracteristicas": { "tipo": "Lager", "origen": "México" } },
      { "id_producto": 3, "nombre": "Cerveza Kunstmann", "id_categoria": 1, "precio_venta": 2800, "stock_actual": 8, "stock_minimo": 12, "caracteristicas": { "estilo": "Pale Ale", "origen": "Valdivia" } },
      { "id_producto": 9, "nombre": "Coca Cola 1.5L", "id_categoria": 4, "precio_venta": 1990, "stock_actual": 45, "stock_minimo": 15, "caracteristicas": { "litros": 1.5, "retornable": true } }
    ]
  },
  {
    "_id": "6afe15345e5c61820e027a1c",
    "id_proveedor": 2,
    "rut": "77.450.900-K",
    "nombre": "Vinos del Valle",
    "telefono": "227778888",
    "productos": [
      { "id_producto": 4, "nombre": "Vino Casillero", "id_categoria": 2, "precio_venta": 5990, "stock_actual": 30, "stock_minimo": 10, "caracteristicas": { "cepa": "Cabernet Sauvignon", "valle": "Maipo" } },
      { "id_producto": 5, "nombre": "Vino Gato Blanco", "id_categoria": 2, "precio_venta": 3490, "stock_actual": 20, "stock_minimo": 10, "caracteristicas": { "cepa": "Sauvignon Blanc", "valle": "Curicó" } }
    ]
  },
  {
    "_id": "6afe153c5e5c61820e027a1d",
    "id_proveedor": 3,
    "rut": "81.220.330-5",
    "nombre": "Comercial El Roble",
    "telefono": "229991111",
    "productos": [
      { "id_producto": 6, "nombre": "Pisco Alto Carmen", "id_categoria": 3, "precio_venta": 8990, "stock_actual": 20, "stock_minimo": 6, "caracteristicas": { "grados_alcohol": 35, "valle": "Elqui" } },
      { "id_producto": 7, "nombre": "Whisky Johnnie Red", "id_categoria": 3, "precio_venta": 15990, "stock_actual": 9, "stock_minimo": 5, "caracteristicas": { "grados_alcohol": 40, "origen": "Escocia" } },
      { "id_producto": 8, "nombre": "Ron Havana Club", "id_categoria": 3, "precio_venta": 12990, "stock_actual": 4, "stock_minimo": 6, "caracteristicas": { "grados_alcohol": 40, "origen": "Cuba" } }
    ]
  }
];

// tabla cliente (las fechas son las mismas del INSERT de Oracle)
var clientes = [
  { id: 1, rut: "18.456.789-2", nombre: "Camila", apellido: "Rojas", fecha_nacimiento: "1994-03-12" },
  { id: 2, rut: "19.111.222-3", nombre: "Matias", apellido: "Fuentes", fecha_nacimiento: "1996-08-05" },
  { id: 3, rut: "17.222.333-4", nombre: "Andrea", apellido: "Pizarro", fecha_nacimiento: "1990-06-18" },
  { id: 4, rut: "25.999.888-7", nombre: "Pedrito", apellido: "Gonzalez", fecha_nacimiento: "2015-08-15" }
];

// tabla venta con su detalle, como quedaron despues de correr el script
// (la venta 5 se agrego en el examen: Andrea se lleva 12 Cerveza Cristal)
var ventas = [
  { id: 1, fecha: "27/11/2026", id_cliente: 1, metodo_pago: "EFECTIVO", total: 20980,
    detalle: [
      { id: 1, id_producto: 1, cantidad: 6, precio_unitario: 1500 },
      { id: 2, id_producto: 4, cantidad: 2, precio_unitario: 5990 }
    ] },
  { id: 2, fecha: "02/12/2026", id_cliente: 3, metodo_pago: "DEBITO", total: 33970,
    detalle: [
      { id: 3, id_producto: 6, cantidad: 2, precio_unitario: 8990 },
      { id: 4, id_producto: 7, cantidad: 1, precio_unitario: 15990 }
    ] },
  { id: 3, fecha: "06/12/2026", id_cliente: 2, metodo_pago: "EFECTIVO", total: 14770,
    detalle: [
      { id: 5, id_producto: 2, cantidad: 4, precio_unitario: 2200 },
      { id: 6, id_producto: 9, cantidad: 3, precio_unitario: 1990 }
    ] },
  // la venta 4 se cargo a mano, sin detalle
  { id: 4, fecha: "06/12/2026", id_cliente: 4, metodo_pago: "DEBITO", total: 4300, detalle: [] },
  { id: 5, fecha: "05/12/2026", id_cliente: 3, metodo_pago: "EFECTIVO", total: 18000,
    detalle: [
      { id: 7, id_producto: 1, cantidad: 12, precio_unitario: 1500 }
    ] }
];
