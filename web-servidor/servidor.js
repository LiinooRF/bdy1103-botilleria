// servidor.js — el backend de la web de la Botilleria Castana.
//
// Sirve la pagina estatica de web/ y ejecuta las operaciones DE VERDAD:
//  - Oracle (node-oracledb, modo thin), usuario botilleria: la conexion llega
//    por entorno (ORACLE_CONN) y la clave nunca se imprime ni se escribe en el
//    codigo (viene por CLAVE_ORACLE, o desde un archivo con CLAVE_RUTA).
//  - MongoDB (driver oficial), base botilleria_db (por entorno, MONGO_URI).
//
// La clave del diseño: UNA conexion de Oracle queda abierta con autocommit
// apagado. Cuando la caja cobra, el INSERT y los triggers corren en esa
// sesion y la transaccion queda PENDIENTE (sin COMMIT): por eso la pagina
// ve el stock descontado antes de confirmar, igual que sqlplus en la misma
// sesion. Confirmar hace COMMIT y recien ahi repite el movimiento en MongoDB
// (alla no hay triggers); Deshacer hace ROLLBACK y Mongo ni se entera.
//
// La consola de la pagina muestra las sentencias que se ejecutan aca y
// formatea las respuestas reales de Oracle al estilo de sqlplus (las lineas
// de error salen tal cual del ORA- que devuelve el driver; la corrida real
// de sqlplus esta guardada en resultados/ para comparar).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const oracledb = require('oracledb');
const { MongoClient, ObjectId } = require('mongodb');

const RAIZ = path.resolve(__dirname, '..');
const WEB = path.join(RAIZ, 'web');
const SCRIPT_ORACLE = path.join(RAIZ, 'codigo-oracle', 'castana-examen.sql');
const PUERTO = 8899;

const NL = String.fromCharCode(10);
const COMILLAS = String.fromCharCode(34);
const SIMPLE = String.fromCharCode(39);

// ------------------------------------------------------------------
// conexiones
// ------------------------------------------------------------------

// configuracion por entorno (la usa docker-compose.yml): CLAVE_ORACLE o
// CLAVE_RUTA (archivo con la clave), ORACLE_CONN, MONGO_URI, HOST (donde
// escucha la web) y RESTABLECER_DRIVER (restablecer sin sqlplus en docker).
// Lo que no llegue por entorno cae en la misma maquina.
const RUTA_CLAVE = process.env.CLAVE_RUTA || path.join(RAIZ, 'acceso-oracle.txt');
const ORACLE_CONN = process.env.ORACLE_CONN || '127.0.0.1:1521/XEPDB1';
const HOST = process.env.HOST || '127.0.0.1';

function claveOracle() {
  // en el stack de docker la clave llega por entorno (CLAVE_ORACLE, demo);
  // en la maquina de siempre se lee del archivo, y nunca queda en logs
  if (process.env.CLAVE_ORACLE) return process.env.CLAVE_ORACLE;
  const texto = fs.readFileSync(RUTA_CLAVE, 'utf8');
  const m = texto.match(/BOTILLERIA_PASSWORD:\s*([A-Za-z0-9]+)/);
  if (!m) {
    throw new Error('no encontre BOTILLERIA_PASSWORD en ' + RUTA_CLAVE);
  }
  return m[1];
}

let conn = null;          // la sesion de Oracle con la transaccion pendiente
let mongo = null;         // cliente MongoDB conectado
let pendiente = null;     // {tipo, titulo, items, texto}: lo que falta confirmar
let ocupadoServidor = false;

async function conexion() {
  if (conn === null) {
    conn = await oracledb.getConnection({
      user: 'botilleria',
      password: claveOracle(),
      connectString: ORACLE_CONN
    });
    pendiente = null; // si la sesion se recreo, la transaccion vieja se perdio
  }
  return conn;
}

function seCayoLaConexion(e) {
  const n = e && e.errorNum;
  return n === 3113 || n === 3114 || n === 28 || n === 1012 ||
         String(e && e.message || '').indexOf('NJS-') === 0 ||
         String(e && e.message || '').indexOf('DPI-') === 0;
}

async function mongoCliente() {
  if (mongo === null) {
    mongo = new MongoClient(process.env.MONGO_URI || 'mongodb://127.0.0.1:27018');
    await mongo.connect();
  }
  return mongo.db('botilleria_db');
}

// ------------------------------------------------------------------
// helpers de pasos (los mismos que arma la pagina)
// ------------------------------------------------------------------

function paso(c, t, x) { return { c: c, t: t, x: x }; }
function sqlp(x) { return paso('o', 'sql', x); }
function salida(x) { return paso('o', 'salida', x); }
function nota(x) { return paso('o', 'nota', x); }
function titulop(x) { return paso('o', 'titulo', x); }
function pasoMongo(x) { return paso('m', 'mongo', x); }

function comillas(texto) { return SIMPLE + texto + SIMPLE; }
function entreDobles(texto) { return COMILLAS + texto + COMILLAS; }

// ---- tablaSelect: el formato con que sqlplus imprime un SELECT ----
function rpad(texto, largo) { let s = String(texto); while (s.length < largo) { s = s + ' '; } return s; }
function lpad(texto, largo) { let s = String(texto); while (s.length < largo) { s = ' ' + s; } return s; }
function repetir(letra, largo) { let s = ''; while (s.length < largo) { s = s + letra; } return s; }
function quitarCola(texto) { let s = texto; while (s.length > 0 && s.charAt(s.length - 1) === ' ') { s = s.substring(0, s.length - 1); } return s; }

function tablaSelect(columnas, filas) {
  if (filas.length === 0) { return 'no rows selected'; }
  const anchos = [];
  let c, f;
  for (c = 0; c < columnas.length; c++) { anchos[c] = columnas[c].titulo.length; }
  for (f = 0; f < filas.length; f++) {
    for (c = 0; c < columnas.length; c++) {
      anchos[c] = Math.max(anchos[c], String(filas[f][c]).length);
    }
  }
  for (c = 0; c < columnas.length; c++) {
    if (columnas[c].tipo === 'numero') { anchos[c] = Math.max(anchos[c], 10) + 1; }
  }
  const encabezado = [];
  const separador = [];
  for (c = 0; c < columnas.length; c++) {
    encabezado.push(rpad(columnas[c].titulo, anchos[c]));
    separador.push(repetir('-', anchos[c]));
  }
  const lineas = [quitarCola(encabezado.join(' ')), quitarCola(separador.join(' '))];
  for (f = 0; f < filas.length; f++) {
    const celdas = [];
    for (c = 0; c < columnas.length; c++) {
      celdas.push(columnas[c].tipo === 'numero' ? lpad(filas[f][c], anchos[c]) : rpad(filas[f][c], anchos[c]));
    }
    lineas.push(quitarCola(celdas.join(' ')));
  }
  return lineas.join(NL);
}

// ---- bloques de error: las lineas ORA- salen del error real ----
// el driver agrega una linea "Help: https://..." que sqlplus no imprime
function lineasOra(e) {
  return String(e.message).split(NL).filter(l => l !== '' && l.indexOf('Help: ') !== 0);
}

function errorDeTrigger(insert, e) {
  return paso('o', 'error', [insert.split(NL)[0], '            *', 'ERROR at line 1:']
    .concat(lineasOra(e)).join(NL));
}

function errorDeCall(llamada, e) {
  return paso('o', 'error', [llamada.replace(';', ''), '     *', 'ERROR at line 1:']
    .concat(lineasOra(e)).join(NL));
}

// ------------------------------------------------------------------
// lectura del estado (ve lo pendiente: es la misma sesion)
// ------------------------------------------------------------------

function numero(v) { return v === null || v === undefined ? null : Number(v); }

function docMongo(d) {
  return {
    _id: String(d._id),
    id_proveedor: numero(d.id_proveedor),
    rut: d.rut,
    nombre: d.nombre,
    telefono: d.telefono,
    productos: (d.productos || []).map(p => ({
      id_producto: numero(p.id_producto),
      nombre: p.nombre,
      id_categoria: numero(p.id_categoria),
      precio_venta: numero(p.precio_venta),
      stock_actual: numero(p.stock_actual),
      stock_minimo: numero(p.stock_minimo),
      caracteristicas: normalizar(p.caracteristicas)
    }))
  };
}

function normalizar(obj) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) { return obj; }
  const o = {};
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    o[k] = v && typeof v.toNumber === 'function' ? v.toNumber() : v;
  }
  return o;
}

async function leerEstado(c) {
  const productos = await c.execute(
    'SELECT id_producto, nombre, id_categoria, id_proveedor, precio_venta, stock_actual, stock_minimo ' +
    'FROM producto ORDER BY id_producto');
  const producto = productos.rows.map(r => ({
    id: numero(r[0]), nombre: r[1], id_categoria: numero(r[2]), id_proveedor: numero(r[3]),
    precio_venta: numero(r[4]), stock_actual: numero(r[5]), stock_minimo: numero(r[6])
  }));

  const ventasR = await c.execute(
    'SELECT v.id_venta, TO_CHAR(v.fecha_venta, \'DD/MM/YYYY\'), v.id_cliente, v.metodo_pago, v.total ' +
    'FROM venta v ORDER BY v.id_venta');
  const detallesR = await c.execute(
    'SELECT id_detalle, id_venta, id_producto, cantidad, precio_unitario FROM detalle_venta ORDER BY id_detalle');
  const ventas = ventasR.rows.map(r => ({
    id: numero(r[0]), fecha: r[1], id_cliente: numero(r[2]), metodo_pago: r[3], total: numero(r[4]), detalle: []
  }));
  const porVenta = {};
  ventas.forEach(v => { porVenta[v.id] = v; });
  detallesR.rows.forEach(r => {
    const v = porVenta[numero(r[1])];
    if (v) {
      v.detalle.push({ id: numero(r[0]), id_producto: numero(r[2]), cantidad: numero(r[3]), precio_unitario: numero(r[4]) });
    }
  });

  const bitR = await c.execute(
    'SELECT id_bitacora, TO_CHAR(fecha, \'DD/MM/YYYY\'), nivel, id_producto, precio_anterior, precio_nuevo, usuario ' +
    'FROM bitacora_precios ORDER BY id_bitacora');
  const bitacora = bitR.rows.map(r => ({
    id: numero(r[0]), fecha: r[1], nivel: r[2], id_producto: numero(r[3]),
    precio_anterior: numero(r[4]), precio_nuevo: numero(r[5]), usuario: r[6]
  }));

  const proxR = await c.execute(
    'SELECT (SELECT NVL(MAX(id_venta), 0) + 1 FROM venta), ' +
    '       (SELECT NVL(MAX(id_detalle), 0) + 1 FROM detalle_venta) FROM dual');

  const db = await mongoCliente();
  const docs = await db.collection('proveedores').find().sort({ id_proveedor: 1 }).toArray();

  return {
    producto: producto,
    mongo: docs.map(docMongo),
    ventas: ventas,
    bitacora: bitacora,
    proximaVenta: numero(proxR.rows[0][0]),
    proximoDetalle: numero(proxR.rows[0][1])
  };
}

// la respuesta estandar: pasos para la consola + estado fresco + aviso
function respuesta(ok, extra) {
  const r = { ok: ok };
  if (extra) { Object.assign(r, extra); }
  return r;
}

// ------------------------------------------------------------------
// operacion 1: vender en la caja
// ------------------------------------------------------------------

async function apiVenta(c, cuerpo) {
  if (pendiente !== null) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'Ya hay una operación pendiente: confírmala o anúlala antes de vender otra vez.' } });
  }
  const idCliente = Number(cuerpo.idCliente);
  const pago = String(cuerpo.pago || '');
  // el navegador manda los renglones con id_producto (los mismos nombres del
  // carrito); aceptar tambien idProducto por si se llama a mano
  const items = (cuerpo.items || []).map(it => ({
    idProducto: Number(it.idProducto !== undefined ? it.idProducto : it.id_producto),
    cantidad: Number(it.cantidad)
  }));
  if (pago !== 'EFECTIVO' && pago !== 'DEBITO') {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'Forma de pago invalida.' } });
  }
  if (!items.length) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'La boleta esta vacía.' } });
  }
  if (items.some(it => !Number.isInteger(it.idProducto) || !Number.isInteger(it.cantidad) || it.cantidad <= 0)) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'La boleta trae renglones invalidos.' } });
  }

  const cli = await c.execute(
    'SELECT nombre, apellido, fn_verificar_mayoria_edad(:1) FROM cliente WHERE id_cliente = :2',
    [idCliente, idCliente]);
  if (!cli.rows.length) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'El cliente no existe en la base.' } });
  }
  const nombreCliente = cli.rows[0][0] + ' ' + cli.rows[0][1];
  const laEdad = numero(cli.rows[0][2]);

  const prox = await c.execute(
    'SELECT (SELECT NVL(MAX(id_venta), 0) + 1 FROM venta), ' +
    '       (SELECT NVL(MAX(id_detalle), 0) + 1 FROM detalle_venta) FROM dual');
  const idVenta = numero(prox.rows[0][0]);
  let idDetalle = numero(prox.rows[0][1]);

  const pasos = [];
  const lineasTicket = [];
  const detalleVenta = [];
  const itemsMov = [];

  pasos.push(titulop('--- venta ' + idVenta + ': ' + nombreCliente + ' | ' + pago + ' ---'));
  const insertVenta = [
    'INSERT INTO venta (id_venta, fecha_venta, id_cliente, total, metodo_pago)',
    'VALUES (' + idVenta + ', SYSDATE, ' + idCliente + ', 0, ' + comillas(pago) + ');'
  ].join(NL);
  pasos.push(sqlp(insertVenta));
  await c.execute(insertVenta.replace(/;\s*$/, ''));
  pasos.push(salida('1 row created.'));

  for (let i = 0; i < items.length; i++) {
    const idProducto = items[i].idProducto;
    const cantidad = items[i].cantidad;

    const prod = await c.execute(
      'SELECT p.nombre, p.precio_venta, p.stock_actual, cat.nombre, cat.requiere_mayor_edad ' +
      'FROM producto p JOIN categoria cat ON cat.id_categoria = p.id_categoria ' +
      'WHERE p.id_producto = :1', [idProducto]);
    if (!prod.rows.length) {
      throw new Error('producto ' + idProducto + ' no existe');
    }
    const nombreProd = prod.rows[0][0];
    const precio = numero(prod.rows[0][1]);
    const stock = numero(prod.rows[0][2]);
    const nombreCat = prod.rows[0][3];
    const exige = String(prod.rows[0][4]);

    // lo mismo que cuenta la funcion privada del package
    const comp = await c.execute(
      'SELECT NVL(SUM(d.cantidad), 0) FROM detalle_venta d ' +
      'JOIN venta v ON v.id_venta = d.id_venta ' +
      'WHERE d.id_producto = :1 AND v.id_cliente = :2', [idProducto, idCliente]);
    const compradas = numero(comp.rows[0][0]);

    // el descuento lo responde el package de verdad
    const desc = await c.execute(
      'SELECT pkg_botilleria.funcion_descuento_cliente(' + idProducto + ', ' + idCliente + ') AS pct_descuento FROM dual');
    const pct = numero(desc.rows[0][0]);
    const unitario = Math.round(precio * (100 - pct) / 100);
    const subtotal = unitario * cantidad;

    pasos.push(nota('linea ' + (i + 1) + ': ' + cantidad + ' x ' + nombreProd));
    pasos.push(sqlp('SELECT pkg_botilleria.funcion_descuento_cliente(' + idProducto + ', ' + idCliente + ') AS pct_descuento FROM dual;'));
    pasos.push(salida(tablaSelect([{ titulo: 'PCT_DESCUENTO', tipo: 'numero' }], [[pct]])));
    pasos.push(nota('la funcion publica pregunta a la rutina PRIVADA unidades_compradas(' + idProducto + ', ' + idCliente + '): ' +
      compradas + ' unidades compradas antes' + (pct > 0 ? ', mas de 10, devuelve 8%' : ', no pasa de 10, devuelve 0%')));

    const insert = [
      'INSERT INTO detalle_venta (id_detalle, id_venta, id_producto, cantidad, precio_unitario, subtotal)',
      'VALUES (' + idDetalle + ', ' + idVenta + ', ' + idProducto + ', ' + cantidad + ', ' + unitario + ', ' + subtotal + ');'
    ].join(NL);
    pasos.push(sqlp(insert));

    // el INSERT de verdad: los triggers validan y descuentan el stock solos
    try {
      await c.execute(insert.replace(/;\s*$/, ''));
    } catch (e) {
      // un trigger rechazo la linea: se muestra el error tal cual y se
      // revierte toda la venta (igual que hacia la aplicacion antes)
      pasos.push(errorDeTrigger(insert, e));
      pasos.push(nota('Oracle revirtio esa linea, pero la venta y las lineas anteriores quedaron pendientes: la aplicacion revierte todo'));
      await c.rollback();
      pasos.push(sqlp('ROLLBACK;'));
      pasos.push(salida('Rollback complete.'));
      pasos.push(paso('m', 'nota', 'No se ejecuta nada aca: como Oracle rechazo la venta, no hay stock que descontar'));

      let textoRechazo = (lineasOra(e)[0] || ('ORA-' + e.errorNum)).replace('anios', 'años');
      while (textoRechazo.charAt(textoRechazo.length - 1) === '.' ||
             textoRechazo.charAt(textoRechazo.length - 1) === ' ') {
        textoRechazo = textoRechazo.substring(0, textoRechazo.length - 1);
      }
      return respuesta(false, {
        pasos: pasos,
        aviso: { tipo: 'error', texto: 'Venta rechazada: ' + textoRechazo + '. No cambio nada en las dos bases (ROLLBACK).' }
      });
    }

    pasos.push(salida('1 row created.'));
    pasos.push(nota('trg_control_stock_venta: hay stock (' + stock + ' >= ' + cantidad + '), descuenta ' + cantidad + ' con UPDATE producto'));
    if (exige === 'S') {
      pasos.push(nota('trg_control_venta_alcohol: la categoria ' + nombreCat + ' exige mayor de edad y ' + cli.rows[0][0] + ' tiene ' + laEdad + ' anios, pasa'));
    } else {
      pasos.push(nota('trg_control_venta_alcohol: la categoria ' + nombreCat + ' no exige mayor de edad, no revisa nada'));
    }

    lineasTicket.push({ nombre: nombreProd, cantidad: cantidad, unitario: unitario, subtotal: subtotal, pct: pct });
    detalleVenta.push({ id: idDetalle, id_producto: idProducto, cantidad: cantidad, precio_unitario: unitario });
    itemsMov.push({ id_producto: idProducto, campo: 'stock_actual', delta: -cantidad });
    idDetalle++;
  }

  const update = [
    'UPDATE venta v',
    'SET total = NVL((SELECT SUM(d.subtotal) FROM detalle_venta d WHERE d.id_venta = v.id_venta), v.total)',
    'WHERE v.id_venta = ' + idVenta + ';'
  ].join(NL);
  pasos.push(sqlp(update));
  await c.execute(update.replace(/;\s*$/, ''));
  pasos.push(salida('1 row updated.'));
  pasos.push(nota('La venta quedo pendiente (sin COMMIT). Al confirmarla se guarda y MongoDB descuenta el mismo stock'));

  // datos reales de la venta recien insertada (misma sesion: la ve pendiente)
  const ven = await c.execute(
    'SELECT TO_CHAR(fecha_venta, \'DD/MM/YYYY\'), total FROM venta WHERE id_venta = :1', [idVenta]);
  const venta = {
    id: idVenta, fecha: ven.rows[0][0], id_cliente: idCliente, metodo_pago: pago,
    total: numero(ven.rows[0][1]), detalle: detalleVenta
  };

  pendiente = {
    tipo: 'venta',
    titulo: 'venta ' + idVenta,
    items: itemsMov,
    texto: 'Venta ' + idVenta + ' confirmada: Oracle hizo COMMIT y MongoDB desconto el stock de ' + itemsMov.length + ' producto(s).'
  };

  return respuesta(true, {
    pasos: pasos,
    estado: await leerEstado(c),
    ticket: { estado: 'pendiente', venta: venta, lineas: lineasTicket },
    aviso: { tipo: 'pendiente', texto: 'Boleta ' + idVenta + ' aceptada por los triggers y pendiente en Oracle (sin COMMIT). Confírmala para que MongoDB descuente el mismo stock; anúlala y se revierte todo.' }
  });
}

function primerasLineas(e) {
  return lineasOra(e).join(NL);
}

// ------------------------------------------------------------------
// confirmar (COMMIT + updateOne en MongoDB) y deshacer (ROLLBACK)
// ------------------------------------------------------------------

// confirmar: COMMIT en Oracle y el mismo movimiento con updateOne en MongoDB
async function confirmar(c) {
  if (pendiente === null) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'No hay nada pendiente que confirmar.' } });
  }
  const mov = pendiente;
  const pasos = [];

  await c.commit();
  pasos.push(sqlp('COMMIT;'));
  pasos.push(salida('Commit complete.'));

  pasos.push(paso('m', 'titulo', '--- ' + mov.titulo + ' ---'));
  let explicacion = 'Oracle ya confirmo. En MongoDB no hay triggers: la aplicacion repite el mismo movimiento con updateOne';
  if (mov.tipo === 'venta') {
    explicacion = explicacion + ' (la venta en si solo queda guardada en Oracle; aca cambia el stock del documento)';
  }
  pasos.push(paso('m', 'nota', explicacion));

  const db = await mongoCliente();
  const col = db.collection('proveedores');

  for (let i = 0; i < mov.items.length; i++) {
    const item = mov.items[i];
    // en que documento vive el producto (para el filtro de mongosh)
    const doc = await col.findOne({ id_proveedor: { $exists: true }, 'productos.id_producto': item.id_producto });
    const idProveedor = doc ? Number(doc.id_proveedor) : null;
    const prod = doc ? doc.productos.find(p => Number(p.id_producto) === Number(item.id_producto)) : null;
    const antes = prod ? Number(prod[item.campo]) : null;
    const valor = item.campo === 'stock_actual' ? antes + item.delta : item.valor;

    const filtro = '{ id_proveedor: ' + idProveedor + ', ' + entreDobles('productos.id_producto') + ': ' + item.id_producto + ' }';
    let resultado;
    if (item.campo === 'stock_actual') {
      pasos.push(pasoMongo([
        'db.proveedores.updateOne(',
        '  ' + filtro,
        '  { $inc: { ' + entreDobles('productos.$.stock_actual') + ': ' + (item.delta >= 0 ? '+' : '') + item.delta + ' } }',
        ')'
      ].join(NL)));
      resultado = await col.updateOne(
        { id_proveedor: idProveedor, 'productos.id_producto': item.id_producto },
        { $inc: { 'productos.$.stock_actual': item.delta } });
    } else {
      pasos.push(pasoMongo([
        'db.proveedores.updateOne(',
        '  ' + filtro,
        '  { $set: { ' + entreDobles('productos.$.precio_venta') + ': ' + valor + ' } }',
        ')'
      ].join(NL)));
      resultado = await col.updateOne(
        { id_proveedor: idProveedor, 'productos.id_producto': item.id_producto },
        { $set: { 'productos.$.precio_venta': valor } });
    }

    // la respuesta de mongosh para un updateOne que encontro el documento
    pasos.push(paso('m', 'salida', [
      '{',
      '  acknowledged: ' + (resultado.acknowledged ? 'true' : 'false') + ',',
      '  insertedId: null,',
      '  matchedCount: ' + resultado.matchedCount + ',',
      '  modifiedCount: ' + resultado.modifiedCount + ',',
      '  upsertedCount: ' + (resultado.upsertedCount || 0),
      '}'
    ].join(NL)));
    pasos.push(paso('m', 'nota', item.campo + ' del producto ' + item.id_producto + ' en el documento: ' + antes + ' a ' + valor));
  }

  pendiente = null;

  return respuesta(true, {
    pasos: pasos,
    estado: await leerEstado(c),
    aviso: { tipo: 'ok', texto: mov.texto }
  });
}

async function apiDeshacer(c) {
  if (pendiente === null) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'No hay nada pendiente que deshacer.' } });
  }
  await c.rollback();
  pendiente = null;
  const pasos = [
    sqlp('ROLLBACK;'),
    salida('Rollback complete.'),
    nota('Con el ROLLBACK se pierde todo lo que estaba pendiente. MongoDB ni se entero, porque recien se actualizaba al confirmar')
  ];
  return respuesta(true, {
    pasos: pasos,
    estado: await leerEstado(c),
    aviso: { tipo: 'ok', texto: 'Operación anulada: las dos bases quedaron como estaban antes.' }
  });
}

// ------------------------------------------------------------------
// operacion 2: reponer en la bodega
// ------------------------------------------------------------------

async function apiReponer(c, cuerpo) {
  if (pendiente !== null) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'Ya hay una operación pendiente: confírmala o anúlala antes.' } });
  }
  const idProducto = Number(cuerpo.idProducto);
  const unidades = Number(cuerpo.unidades);
  if (!Number.isInteger(unidades) || unidades <= 0) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'Escribe cuantas unidades llegaron (un numero entero mayor que cero) y aprieta Reponer.' } });
  }

  const prod = await c.execute('SELECT nombre, stock_actual FROM producto WHERE id_producto = :1', [idProducto]);
  if (!prod.rows.length) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'El producto no existe en la base.' } });
  }
  const nombre = prod.rows[0][0];
  const antes = numero(prod.rows[0][1]);

  const update = [
    'UPDATE producto',
    'SET stock_actual = stock_actual + ' + unidades,
    'WHERE id_producto = ' + idProducto + ';'
  ].join(NL);
  const pasos = [
    titulop('--- reposicion: ' + nombre + ' (producto ' + idProducto + ') ---'),
    sqlp(update),
    salida('1 row updated.'),
    nota('El stock del producto ' + idProducto + ' paso de ' + antes + ' a ' + (antes + unidades) + '. No se activa la bitacora de precios: ese trigger solo mira UPDATE OF precio_venta'),
    nota('Quedo pendiente (sin COMMIT)')
  ];
  await c.execute(update.replace(/;\s*$/, ''));

  pendiente = {
    tipo: 'reponer',
    titulo: 'reposicion de ' + nombre,
    items: [{ id_producto: idProducto, campo: 'stock_actual', delta: unidades }],
    texto: 'Reposición confirmada: ' + nombre + ' sumo ' + unidades + ' unidades en las dos bases.'
  };

  return respuesta(true, {
    pasos: pasos,
    estado: await leerEstado(c),
    aviso: { tipo: 'pendiente', texto: 'La reposición de ' + nombre + ' (+' + unidades + ') esta pendiente en Oracle (sin COMMIT). Confírmala para que MongoDB sume las mismas unidades.' }
  });
}

// ------------------------------------------------------------------
// operacion 3: cambiar precios por proveedor
// ------------------------------------------------------------------

async function apiAlza(c, cuerpo) {
  if (pendiente !== null) {
    return respuesta(false, { aviso: { tipo: 'error', texto: 'Ya hay una operación pendiente: confírmala o anúlala antes.' } });
  }
  const idProveedor = Number(cuerpo.idProveedor);
  const crudo = String(cuerpo.pctTexto === undefined ? '' : cuerpo.pctTexto).trim();
  const textoPct = crudo === '' ? 'NULL' : crudo;
  const llamada = 'CALL pr_actualizar_precios_por_proveedor(' + idProveedor + ', ' + textoPct + ');';
  const pasos = [
    titulop('--- cambio de precios: proveedor ' + idProveedor + ', alza ' + textoPct + '% ---'),
    sqlp(llamada)
  ];

  // el buffer de DBMS_OUTPUT de esta sesion (para el listado del procedimiento)
  await c.execute('BEGIN DBMS_OUTPUT.ENABLE(NULL); END;');

  try {
    await c.execute(llamada.replace(/;\s*$/, ''));
  } catch (e) {
    // el procedimiento valido y rechazo: ORA-20010 (proveedor) o ORA-20011 (excepcion propia)
    pasos.push(errorDeCall(llamada, e));
    await c.rollback();
    let aviso;
    if (e.errorNum === 20010) {
      aviso = 'El procedimiento fallo: el proveedor ' + idProveedor + ' no existe (ORA-20010). No cambio ningun precio.';
    } else {
      aviso = 'El procedimiento fallo: el porcentaje esta fuera de rango (ORA-20011), es la excepcion propia. No cambio ningun precio.';
    }
    return respuesta(false, { pasos: pasos, aviso: { tipo: 'error', texto: aviso } });
  }

  // las lineas que imprime el procedimiento con DBMS_OUTPUT.PUT_LINE
  const r = await c.execute(
    'DECLARE v_linea VARCHAR2(32767); v_estado NUMBER; v_todo VARCHAR2(32767); BEGIN ' +
    'LOOP DBMS_OUTPUT.GET_LINE(v_linea, v_estado); EXIT WHEN v_estado != 0; ' +
    'v_todo := v_todo || v_linea || CHR(10); END LOOP; :salida := v_todo; END;',
    { salida: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 32767 } });
  const lineas = String(r.outBinds.salida || '').split(NL).filter(l => l !== '');
  const corte = lineas.findIndex(l => l.indexOf('Se actualizaron') === 0);
  const antes = corte > 0 ? lineas.slice(0, corte) : lineas;
  const despues = corte > 0 ? lineas.slice(corte) : [];
  let cambiados = 0;
  const m = despues.length && despues[0].match(/Se actualizaron (\d+) producto\(s\)/);
  if (m) { cambiados = Number(m[1]); }

  pasos.push(salida(antes.join(NL)));
  if (despues.length) { pasos.push(salida(despues.join(NL))); }
  pasos.push(salida('Call completed.'));
  pasos.push(nota('Un solo UPDATE cambio los ' + cambiados + ' productos del proveedor (SQL%ROWCOUNT = ' + cambiados + '). El procedimiento no hace COMMIT'));

  // la bitacora quedo pendiente junto con los precios: se lee de la misma sesion
  const filas = await c.execute('SELECT nivel, COUNT(*) FROM bitacora_precios GROUP BY nivel ORDER BY nivel');
  let filasFila = 0;
  let filasSentencia = 0;
  filas.rows.forEach(f => {
    if (f[0] === 'FILA') { filasFila = Number(f[1]); } else { filasSentencia = Number(f[1]); }
  });
  pasos.push(nota('trg_bitacora_precio_fila: guardo ' + filasFila + ' registros FILA, uno por producto, con el precio anterior y el nuevo'));
  pasos.push(nota('trg_bitacora_precio_sentencia: guardo ' + filasSentencia + ' registro SENTENCIA por la sentencia completa (no ve :OLD ni :NEW)'));
  pasos.push(sqlp('SELECT nivel, COUNT(*) AS registros FROM bitacora_precios GROUP BY nivel ORDER BY nivel;'));
  const conteo = await c.execute('SELECT nivel, COUNT(*) AS registros FROM bitacora_precios GROUP BY nivel ORDER BY nivel');
  pasos.push(salida(tablaSelect(
    [{ titulo: 'NIVEL', tipo: 'texto' }, { titulo: 'REGISTROS', tipo: 'numero' }],
    conteo.rows.map(f => [f[0], Number(f[1])])
  )));

  // que productos cambiaron y a cuanto: las filas FILA de la bitacora
  const bits = await c.execute(
    'SELECT id_producto, precio_nuevo FROM bitacora_precios WHERE nivel = \'FILA\' ORDER BY id_bitacora');
  const items = bits.rows.map(f => ({ id_producto: numero(f[0]), campo: 'precio_venta', valor: numero(f[1]) }));

  const prov = await c.execute('SELECT nombre FROM proveedor WHERE id_proveedor = :1', [idProveedor]);
  const nombreProv = prov.rows.length ? prov.rows[0][0] : ('' + idProveedor);

  pendiente = {
    tipo: 'precios',
    titulo: 'alza del ' + textoPct + '% en los productos de ' + nombreProv,
    items: items,
    texto: 'Alza del ' + textoPct + '% confirmada: cambiaron ' + items.length + ' precios en Oracle y MongoDB, y la bitácora guardo ' + items.length + ' filas + 1 sentencia.'
  };

  return respuesta(true, {
    pasos: pasos,
    estado: await leerEstado(c),
    aviso: { tipo: 'pendiente', texto: 'Alza del ' + textoPct + '% en ' + items.length + ' productos pendiente en Oracle (sin COMMIT). La bitácora ya guardo ' + items.length + ' filas + 1 sentencia; si la anulas, tambien se borra.' }
  });
}

// ------------------------------------------------------------------
// restablecer: se corre el script de nuevo y se recarga MongoDB
// ------------------------------------------------------------------

function correrScriptOracle() {
  // dentro de un contenedor no hay docker ni sqlplus: el script se corre con
  // el driver (RESTABLECER_DRIVER=1 en docker-compose.yml). Fuera, igual que
  // siempre, con sqlplus dentro del contenedor oracle-xe-botilleria.
  if (process.env.RESTABLECER_DRIVER === '1') {
    return correrScriptOracleDriver();
  }
  return new Promise((resolve, reject) => {
    const script = fs.readFileSync(SCRIPT_ORACLE, 'utf8');
    const hijo = spawn('docker', ['exec', '-i', 'oracle-xe-botilleria', 'sqlplus', '-s', '-L', '/nolog'], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let salida = '';
    hijo.stdout.on('data', d => { salida += String(d); });
    hijo.stderr.on('data', d => { salida += String(d); });
    // la clave va por stdin (no queda en la lista de procesos)
    hijo.stdin.write('CONNECT botilleria/' + claveOracle() + '@XEPDB1' + NL);
    hijo.stdin.write(script + NL);
    hijo.stdin.write('EXIT' + NL);
    hijo.stdin.end();
    hijo.on('close', () => resolve(salida));
    hijo.on('error', reject);
  });
}

// Corre el script sin sqlplus ni docker: se divide el archivo en sentencias
// y se ejecutan con el driver en una sesion propia. Devuelve las lineas de
// error al estilo de sqlplus; el estado final se verifica aparte, igual que
// con sqlplus. Los errores de los DROP iniciales y de las pruebas a proposito
// son normales.
//
// Reglas del corte:
//  - Una unidad PL/SQL (bloque anonimo DECLARE/BEGIN, o CREATE OR REPLACE de
//    FUNCTION/PROCEDURE/PACKAGE/TRIGGER, que llevan declaraciones con ";" ANTES
//    del BEGIN) termina en la linea "/" sola y se manda completa, con sus ";".
//  - SQL plano termina en la linea que acaba en ";" y se manda SIN el punto y
//    coma final (el driver lo rechaza con ORA-00911).
async function correrScriptOracleDriver() {
  const script = fs.readFileSync(SCRIPT_ORACLE, 'utf8');
  const sentencias = [];
  let buf = [];
  let hastaBarra = false;
  for (const linea of script.split(NL)) {
    const t = linea.trim();
    if (t === '/') {
      if (buf.join(NL).trim()) { sentencias.push({ texto: buf.join(NL), plsql: hastaBarra }); }
      buf = [];
      hastaBarra = false;
      continue;
    }
    if (!hastaBarra && /^CREATE\s+OR\s+REPLACE\s+(FUNCTION|PROCEDURE|PACKAGE|TRIGGER)/i.test(t)) {
      hastaBarra = true;
    }
    if (!hastaBarra && (t === 'DECLARE' || t === 'BEGIN' || t.indexOf('DECLARE ') === 0 || t.indexOf('BEGIN ') === 0)) {
      hastaBarra = true;
    }
    buf.push(linea);
    if (!hastaBarra && /;\s*$/.test(linea)) {
      if (buf.join(NL).trim()) { sentencias.push({ texto: buf.join(NL).replace(/;\s*$/, ''), plsql: false }); }
      buf = [];
    }
  }
  if (buf.join(NL).trim()) { sentencias.push({ texto: buf.join(NL), plsql: hastaBarra }); }

  const c = await oracledb.getConnection({ user: 'botilleria', password: claveOracle(), connectString: ORACLE_CONN });
  let salida = '';
  try {
    for (const s of sentencias) {
      // saltar trozos que solo traen comentarios (el driver los rechaza)
      const util = s.texto.replace(/^--[^\n]*$/gm, '').trim();
      if (!util) continue;
      try {
        await c.execute(s.texto);
      } catch (e) {
        salida += String(e.message).split(NL)[0] + NL;
      }
    }
    await c.rollback().catch(() => {});
  } finally {
    await c.close().catch(() => {});
  }
  return salida;
}

async function apiRestablecer(c) {
  if (conn !== null) {
    await c.rollback();
    pendiente = null;
  }

  // el script se corre en su propia sesion (sqlplus) y hace COMMIT.
  // Los DROP de arriba pueden reclamar por objetos que ya no existen:
  // sqlplus sigue de todas formas, asi que lo que importa es el estado final.
  const texto = await correrScriptOracle();
  conn = null; // sesion nueva para leer el resultado del script

  const c2 = await conexion();
  const ver = await c2.execute(
    'SELECT (SELECT COUNT(*) FROM producto), (SELECT COUNT(*) FROM venta), ' +
    '       (SELECT COUNT(*) FROM bitacora_precios), ' +
    '       (SELECT precio_venta FROM producto WHERE id_producto = 1), ' +
    '       (SELECT stock_actual FROM producto WHERE id_producto = 9) FROM dual');
  const productosOk = numero(ver.rows[0][0]) === 9;
  const ventasOk = numero(ver.rows[0][1]) === 5;
  const bitacoraOk = numero(ver.rows[0][2]) === 0;
  const precioOk = numero(ver.rows[0][3]) === 1500;
  const cocaOk = numero(ver.rows[0][4]) === 45;
  if (!(productosOk && ventasOk && bitacoraOk && precioOk && cocaOk)) {
    const conErrores = texto.split(NL).filter(l => l.indexOf('ORA-') === 0 || l.indexOf('SP2-') === 0);
    return respuesta(false, {
      aviso: { tipo: 'error', texto: 'El script no dejo la base como al partir (' +
        ver.rows[0].join(' / ') + '). ' + (conErrores.length ? conErrores[0] : 'Revisa el log del servidor.') }
    });
  }

  // MongoDB vuelve al estado de los JSON entregados
  const db = await mongoCliente();
  const col = db.collection('proveedores');
  const provs = JSON.parse(fs.readFileSync(path.join(__dirname, 'datos-mongo', 'botilleria_db.proveedores.json'), 'utf8'));
  // el _id viene en JSON extendido ({ $oid: ... }): se convierte a ObjectId de verdad
  provs.forEach(d => {
    if (d._id && typeof d._id === 'object' && d._id.$oid) {
      d._id = new ObjectId(d._id.$oid);
    }
  });
  await col.deleteMany({});
  await col.insertMany(provs);
  const colCat = db.collection('categorias');
  const cats = JSON.parse(fs.readFileSync(path.join(__dirname, 'datos-mongo', 'botilleria_db.categorias.json'), 'utf8'));
  await colCat.deleteMany({});
  await colCat.insertMany(cats);

  const pasos = [
    titulop('--- datos restablecidos a los del script ---'),
    paso('m', 'titulo', '--- datos restablecidos a los del script ---')
  ];
  return respuesta(true, {
    pasos: pasos,
    estado: await leerEstado(c2),
    aviso: { tipo: 'ok', texto: 'Datos restablecidos: las dos bases quedaron como al partir, con las 5 boletas del script.' }
  });
}

// ------------------------------------------------------------------
// http
// ------------------------------------------------------------------

const MIMES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function servirEstatico(req, res) {
  let ruta = req.url === '/' ? '/index.html' : req.url;
  ruta = ruta.split('?')[0];
  const archivo = path.normalize(path.join(WEB, ruta));
  if (archivo.indexOf(WEB) !== 0) {
    res.writeHead(404); res.end('no encontrado'); return;
  }
  fs.readFile(archivo, (err, datos) => {
    if (err) { res.writeHead(404); res.end('no encontrado'); return; }
    res.writeHead(200, { 'Content-Type': MIMES[path.extname(archivo)] || 'application/octet-stream' });
    res.end(datos);
  });
}

function leerCuerpo(req) {
  return new Promise((resolve) => {
    let datos = '';
    req.on('data', d => { datos += String(d); });
    req.on('end', () => { resolve(datos ? JSON.parse(datos) : {}); });
  });
}

const OPERACIONES = {
  '/api/venta': apiVenta,
  '/api/reponer': apiReponer,
  '/api/alza': apiAlza,
  '/api/confirmar': (c) => confirmar(c),
  '/api/deshacer': apiDeshacer,
  '/api/restablecer': apiRestablecer
};

const servidor = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url === '/api/estado' || req.url.indexOf('/api/estado?') === 0)) {
      const c = await conexion();
      const estado = await leerEstado(c);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, estado: estado, pendiente: pendiente !== null }));
      return;
    }
    if (req.method === 'POST' && OPERACIONES[req.url]) {
      if (ocupadoServidor) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, aviso: { tipo: 'error', texto: 'Ya hay una operacion corriendo.' } }));
        return;
      }
      ocupadoServidor = true;
      let resultado;
      try {
        const cuerpo = await leerCuerpo(req);
        const c = await conexion();
        resultado = await OPERACIONES[req.url](c, cuerpo);
      } finally {
        ocupadoServidor = false;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(resultado));
      return;
    }
    if (req.method === 'GET') {
      servirEstatico(req, res);
      return;
    }
    res.writeHead(405); res.end('metodo no permitido');
  } catch (e) {
    if (seCayoLaConexion(e)) { conn = null; pendiente = null; }
    // una operacion que revienta a mitad de camino (bind invalido, error de
    // red, lo que sea) deja la sesion de Oracle con la transaccion abierta y
    // a veces el driver con un candado interno: soltar la conexion para que
    // la proxima peticion arranque con una sesion limpia (Oracle revierte lo
    // no confirmado al cerrar la sesion). No se espera el close para no
    // colgar la respuesta si la conexion quedo en mal estado.
    else if (req.method === 'POST' && conn !== null && pendiente === null) {
      const vieja = conn;
      conn = null;
      vieja.close().catch(() => {});
    }
    console.log('[' + new Date().toISOString() + '] error en ' + req.url + ': ' + (e.errorNum || '') + ' ' + e.message);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: false,
      aviso: { tipo: 'error', texto: 'La operacion fallo contra la base: ' + primerasLineas(e).split(NL)[0] }
    }));
  }
});

servidor.listen(PUERTO, HOST, () => {
  console.log('web de la botilleria (contra Oracle y MongoDB de verdad) en http://' + HOST + ':' + PUERTO + '/');
  console.log('la transaccion pendiente vive en la sesion de Oracle de este proceso');
});
