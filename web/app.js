// app.js
// Sistema de ventas de la Botilleria Castana para el examen final.
//
// La pagina se comporta como el sistema del local: caja para vender, bodega
// para reponer, precios por proveedor, clientes y boletas. Cada operacion se
// ejecuta DE VERDAD contra las bases: el servidor (web-servidor/servidor.js)
// corre las sentencias en Oracle (los triggers, el package y el procedimiento
// validan alla adentro) dejando la transaccion pendiente, y al confirmar
// repite el mismo movimiento en MongoDB con updateOne. La consola tecnica de
// abajo muestra lo que corrio en cada base, con las respuestas reales
// formateadas como las imprime sqlplus y mongosh.
//
// datos.js queda como referencia de las tablas fijas (categorias, proveedores
// y clientes); el estado vivo (stock, precios, ventas, bitacora, documentos)
// llega siempre del servidor, que lo lee de las dos bases.

var NL = String.fromCharCode(10);        // salto de linea
var COMILLAS = String.fromCharCode(34);  // comilla doble
var SIMPLE = String.fromCharCode(39);    // comilla simple

// ---------------------------------------------------------------
// estado
// ---------------------------------------------------------------

var estado = null;       // datos de las dos bases (confirmados + pendientes)
var respaldo = null;     // copia del estado para poder hacer ROLLBACK
var carrito = [];        // lineas de la boleta: { id_producto, cantidad }
var clienteElegido = null;
var ocupado = false;     // true mientras la consola esta escribiendo
var textoBuscado = '';
var cambios = { oracle: [], mongo: [] };   // productos que acaban de cambiar
var temporizadorCambios = null;
var temporizadorAviso = null;
var filtroCategoria = 0;              // 0 = todas las categorias
var ticket = null;                    // boleta impresa en pantalla: { estado, venta, lineas }

// cuanto tarda la consola entre linea y linea (milisegundos)
var DEMORA = { titulo: 250, sql: 280, mongo: 280, salida: 120, error: 600, nota: 300 };

// ---------------------------------------------------------------
// conversacion con el servidor (que es el que habla con las bases)
// ---------------------------------------------------------------

// POST de una operacion; el servidor responde con los pasos para la consola,
// el estado fresco de las dos bases y el aviso
function llamar(ruta, cuerpo) {
  return fetch(ruta, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo)
  }).then(function (r) { return r.json(); });
}

// el estado vivo se lee del servidor: Oracle y MongoDB de verdad
function cargarEstado() {
  fetch('/api/estado')
    .then(function (r) { return r.json(); })
    .then(function (respuesta) {
      if (!respuesta.ok) {
        mostrarAviso('error', respuesta.aviso ? respuesta.aviso.texto : 'No pude leer el estado de las bases.');
        return;
      }
      estado = respuesta.estado;
      pintarTodo();
    })
    .catch(function () { falloDeRed(); });
}

function falloDeRed() {
  ocupado = false;
  actualizarBotones();
  mostrarAviso('error', 'No pude hablar con el servidor de las bases: revisa que este corriendo (node web-servidor/servidor.js).');
}

// un error del servidor que no trae pasos de consola se avisa directo
function soloAviso(respuesta) {
  ocupado = false;
  actualizarBotones();
  mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
}

function iniciar() {
  limpiarConsolas();
  document.getElementById('fecha-hoy').textContent = fechaHoy();
  pintarCategoria();
  pintarProveedor();
  pintarOpcionesClientes();
  cargarEstado();

  // en el celular la consola parte cerrada para que no tape la caja
  if (window.innerWidth <= 800) {
    cerrarConsola();
  }

  document.getElementById('caja-cliente').addEventListener('change', function () {
    if (ocupado || respaldo !== null || ticket !== null) {
      return;
    }
    var valor = this.value;
    clienteElegido = valor === '' ? null : Number(valor);
    pintarBoleta();
    actualizarBotones();
  });

  document.getElementById('catalogo').addEventListener('click', function (e) {
    var boton = pulsado(e, 'producto');
    if (boton === null) {
      return;
    }
    agregarAlCarrito(Number(boton.getAttribute('data-id')), 1);
  });

  document.getElementById('boleta').addEventListener('click', function (e) {
    var nueva = pulsado(e, 'ticket-nueva');
    if (nueva !== null) {
      nuevaVenta();
      return;
    }
    var menos = pulsado(e, 'menos');
    var mas = pulsado(e, 'mas');
    if (menos !== null) {
      agregarAlCarrito(Number(menos.getAttribute('data-id')), -1);
    } else if (mas !== null) {
      agregarAlCarrito(Number(mas.getAttribute('data-id')), 1);
    }
  });

  document.getElementById('chips-categorias').addEventListener('click', function (e) {
    var chip = pulsado(e, 'chip');
    if (chip === null) {
      return;
    }
    filtroCategoria = Number(chip.getAttribute('data-cat'));
    pintarChips();
    pintarCatalogo();
  });

  document.getElementById('boton-cobrar').addEventListener('click', cobrar);
  document.getElementById('boton-vaciar').addEventListener('click', vaciarBoleta);
  document.getElementById('boton-confirmar').addEventListener('click', confirmar);
  document.getElementById('boton-deshacer').addEventListener('click', deshacer);
  document.getElementById('boton-precio').addEventListener('click', aplicarAlza);
  document.getElementById('boton-restablecer').addEventListener('click', restablecer);
  document.getElementById('boton-limpiar').addEventListener('click', limpiarConsolas);
  document.getElementById('boton-consola').addEventListener('click', alternarConsola);

  document.getElementById('cuerpo-bodega').addEventListener('click', function (e) {
    var boton = pulsado(e, 'boton-reponer');
    if (boton !== null) {
      reponer(Number(boton.getAttribute('data-id')));
    }
  });
  document.getElementById('cuerpo-bodega').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.className === 'reponer-entrada') {
      reponer(Number(e.target.id.split('-')[1]));
    }
  });

  var botonesNav = document.querySelectorAll('.nav-boton[data-modulo]');
  for (var i = 0; i < botonesNav.length; i++) {
    botonesNav[i].addEventListener('click', function () {
      mostrarModulo(this.getAttribute('data-modulo'));
    });
  }

  document.getElementById('buscador').addEventListener('input', function () {
    textoBuscado = this.value.trim().toLowerCase();
    pintarProducto(textoBuscado);
    pintarMongo(textoBuscado);
  });
}

// ---------------------------------------------------------------
// utilidades
// ---------------------------------------------------------------

function copiar(objeto) {
  return JSON.parse(JSON.stringify(objeto));
}

// crea un elemento; la clase y el texto son opcionales
function elemento(etiqueta, clase, texto) {
  var e = document.createElement(etiqueta);
  if (clase) {
    e.className = clase;
  }
  if (texto !== undefined) {
    e.textContent = texto;
  }
  return e;
}

// devuelve el elemento con esa clase donde se hizo clic (o null)
function pulsado(evento, clase) {
  var e = evento.target;
  while (e && e !== document.body) {
    if (e.classList && e.classList.contains(clase)) {
      return e;
    }
    e = e.parentNode;
  }
  return null;
}

// separa los miles con punto (como se escribe en Chile)
function formato(n) {
  var s = String(Math.round(n));
  var salida = '';
  var contador = 0;
  for (var i = s.length - 1; i >= 0; i--) {
    salida = s.charAt(i) + salida;
    contador++;
    if (contador % 3 === 0 && i > 0) {
      salida = '.' + salida;
    }
  }
  return salida;
}

function escaparHtml(texto) {
  return texto.split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;');
}

function dos(n) {
  return (n < 10 ? '0' : '') + n;
}

function fechaHoy() {
  var d = new Date();
  return dos(d.getDate()) + '/' + dos(d.getMonth() + 1) + '/' + d.getFullYear();
}

// la misma formula que fn_verificar_mayoria_edad: trunc de meses / 12
function edad(fechaISO) {
  var nac = new Date(fechaISO + 'T00:00:00');
  var hoy = new Date();
  var meses = (hoy.getFullYear() - nac.getFullYear()) * 12 +
              (hoy.getMonth() - nac.getMonth());
  if (hoy.getDate() < nac.getDate()) {
    meses = meses - 1;
  }
  return Math.floor(meses / 12);
}

function nombreCliente(c) {
  return c.nombre + ' ' + c.apellido;
}

function buscarCliente(id) {
  for (var i = 0; i < clientes.length; i++) {
    if (clientes[i].id === id) {
      return clientes[i];
    }
  }
  return null;
}

function buscarCategoria(id) {
  for (var i = 0; i < oracle.categoria.length; i++) {
    if (oracle.categoria[i].id === id) {
      return oracle.categoria[i];
    }
  }
  return null;
}

function buscarProveedor(id) {
  for (var i = 0; i < oracle.proveedor.length; i++) {
    if (oracle.proveedor[i].id === id) {
      return oracle.proveedor[i];
    }
  }
  return null;
}

// el producto en la tabla de Oracle (con el stock y precio de ahora)
function productoPorId(id) {
  for (var i = 0; i < estado.producto.length; i++) {
    if (estado.producto[i].id === id) {
      return estado.producto[i];
    }
  }
  return null;
}

function esAlcohol(producto) {
  return buscarCategoria(producto.id_categoria).requiere_mayor_edad === 'sí';
}

// el producto dentro del documento de MongoDB
function productoMongoPorId(documentos, idProducto) {
  for (var i = 0; i < documentos.length; i++) {
    for (var j = 0; j < documentos[i].productos.length; j++) {
      if (documentos[i].productos[j].id_producto === idProducto) {
        return { documento: documentos[i], producto: documentos[i].productos[j] };
      }
    }
  }
  return null;
}

// todos los productos embebidos en una sola lista
function productosMongoDe(documentos) {
  var lista = [];
  for (var i = 0; i < documentos.length; i++) {
    for (var j = 0; j < documentos[i].productos.length; j++) {
      lista.push(documentos[i].productos[j]);
    }
  }
  return lista;
}

// cuantas unidades de un producto compro un cliente en las ventas guardadas
// (es lo que hace la funcion privada unidades_compradas del package)
function unidadesCompradas(listaVentas, idProducto, idCliente) {
  var total = 0;
  for (var i = 0; i < listaVentas.length; i++) {
    if (listaVentas[i].id_cliente !== idCliente) {
      continue;
    }
    for (var j = 0; j < listaVentas[i].detalle.length; j++) {
      if (listaVentas[i].detalle[j].id_producto === idProducto) {
        total = total + listaVentas[i].detalle[j].cantidad;
      }
    }
  }
  return total;
}

// funcion_descuento_cliente: 8% si compro mas de 10 unidades del producto
function descuentoDe(idProducto, idCliente) {
  return unidadesCompradas(estado.ventas, idProducto, idCliente) > 10 ? 8 : 0;
}

function coincide(nombre, texto) {
  return nombre.toLowerCase().indexOf(texto) !== -1;
}

// ---------------------------------------------------------------
// consola tecnica (panel fijo abajo)
// ---------------------------------------------------------------

// los pasos llegan armados por el servidor: { c: 'o'|'m', t: tipo, x: texto }

function idConsola(c) {
  return c === 'o' ? 'consola-oracle' : 'consola-mongo';
}

function escribirLinea(c, tipo, texto) {
  var consola = document.getElementById(idConsola(c));
  var linea = elemento('div', 'linea linea-' + tipo);
  var i;

  if (tipo === 'sql' || tipo === 'mongo') {
    var partes = texto.split(NL);
    var prompt = tipo === 'sql' ? 'SQL> ' : 'botilleria_db> ';
    var resto = tipo === 'sql' ? '     ' : '... ';
    for (i = 0; i < partes.length; i++) {
      if (i > 0) {
        linea.appendChild(document.createElement('br'));
      }
      linea.appendChild(elemento('span', 'prompt', i === 0 ? prompt : resto));
      linea.appendChild(document.createTextNode(partes[i]));
    }
  } else if (tipo === 'nota') {
    linea.textContent = '-- ' + texto;
  } else {
    linea.textContent = texto;
  }

  consola.appendChild(linea);
  consola.scrollTop = consola.scrollHeight;
}

function abrirConsola() {
  document.getElementById('consolas-drawer').classList.add('abierta');
  document.getElementById('boton-consola').textContent = 'Ocultar';
}

function cerrarConsola() {
  document.getElementById('consolas-drawer').classList.remove('abierta');
  document.getElementById('boton-consola').textContent = 'Mostrar';
}

function alternarConsola() {
  if (document.getElementById('consolas-drawer').classList.contains('abierta')) {
    cerrarConsola();
  } else {
    abrirConsola();
  }
}

// corre los pasos una por uno, con una pausa entre linea y linea,
// y al terminar llama alFinal
function correr(pasos, alFinal) {
  ocupado = true;
  actualizarBotones();

  // la consola es fija: se abre para que se vea escribir
  abrirConsola();

  var i = 0;

  function siguiente() {
    if (i >= pasos.length) {
      ocupado = false;
      actualizarBotones();
      alFinal();
      return;
    }
    var p = pasos[i];
    i++;
    escribirLinea(p.c, p.t, p.x);
    window.setTimeout(siguiente, DEMORA[p.t] || 150);
  }

  siguiente();
}

function limpiarConsolas() {
  document.getElementById('consola-oracle').innerHTML = '';
  document.getElementById('consola-mongo').innerHTML = '';
  escribirLinea('o', 'titulo', '--- consola Oracle ---');
  escribirLinea('m', 'titulo', '--- consola MongoDB ---');
}

// ---------------------------------------------------------------
// aviso (barra pegajosa arriba de los modulos)
// ---------------------------------------------------------------

function mostrarAviso(tipo, texto) {
  window.clearTimeout(temporizadorAviso);
  document.getElementById('aviso').className = 'aviso aviso-' + tipo;
  document.getElementById('aviso-texto').textContent = texto;
  document.getElementById('aviso-botones').className = tipo === 'pendiente' ? '' : 'oculto';
  // los avisos de ok y de error se solos despues de un rato; el pendiente queda
  if (tipo !== 'pendiente') {
    temporizadorAviso = window.setTimeout(ocultarAviso, 9000);
  }
}

function ocultarAviso() {
  window.clearTimeout(temporizadorAviso);
  document.getElementById('aviso').className = 'aviso oculto';
}

// ---------------------------------------------------------------
// botones y modulos
// ---------------------------------------------------------------

function actualizarBotones() {
  var esperando = ocupado || respaldo !== null;
  var botonCobrar = document.getElementById('boton-cobrar');
  botonCobrar.disabled = esperando || carrito.length === 0 || clienteElegido === null || ticket !== null;
  botonCobrar.textContent = ocupado ? 'Ejecutando...' : 'Cobrar';
  document.getElementById('boton-precio').disabled = esperando;
  document.getElementById('boton-restablecer').disabled = esperando;
  document.getElementById('boton-vaciar').disabled = esperando || ticket !== null;
  document.getElementById('caja-cliente').disabled = esperando || ticket !== null;
  document.getElementById('caja-pago').disabled = esperando || ticket !== null;

  var botones = document.querySelectorAll('.boton-reponer');
  for (var i = 0; i < botones.length; i++) {
    botones[i].disabled = esperando;
  }
  var tarjetas = document.querySelectorAll('#catalogo .producto');
  for (var j = 0; j < tarjetas.length; j++) {
    var agotado = tarjetas[j].className.indexOf('agotado') !== -1;
    tarjetas[j].disabled = esperando || ticket !== null || agotado;
  }

  var botonesAviso = document.getElementById('aviso-botones');
  botonesAviso.className = respaldo !== null ? '' : 'oculto';
  document.getElementById('boton-confirmar').disabled = ocupado;
  document.getElementById('boton-deshacer').disabled = ocupado;
}

function mostrarModulo(nombre) {
  var modulos = ['caja', 'bodega', 'precios', 'clientes', 'ventas', 'bases'];
  for (var i = 0; i < modulos.length; i++) {
    document.getElementById('modulo-' + modulos[i]).className =
      modulos[i] === nombre ? 'modulo' : 'modulo oculto';
  }
  var botonesNav = document.querySelectorAll('.nav-boton[data-modulo]');
  for (var j = 0; j < botonesNav.length; j++) {
    botonesNav[j].className = 'nav-boton' + (botonesNav[j].getAttribute('data-modulo') === nombre ? ' activa' : '');
  }
}

function agregarAlCarrito(idProducto, cuanto) {
  if (ocupado || respaldo !== null || ticket !== null) {
    return;
  }
  for (var i = 0; i < carrito.length; i++) {
    if (carrito[i].id_producto === idProducto) {
      carrito[i].cantidad = carrito[i].cantidad + cuanto;
      if (carrito[i].cantidad <= 0) {
        carrito.splice(i, 1);
      }
      pintarCatalogo();
      pintarBoleta();
      actualizarBotones();
      return;
    }
  }
  if (cuanto > 0) {
    carrito.push({ id_producto: idProducto, cantidad: cuanto });
  }
  pintarCatalogo();
  pintarBoleta();
  actualizarBotones();
}

function vaciarBoleta() {
  if (ocupado || respaldo !== null || ticket !== null) {
    return;
  }
  carrito = [];
  pintarCatalogo();
  pintarBoleta();
  actualizarBotones();
}

// despues de una venta confirmada, el boton Nueva venta vuelve a la caja
function nuevaVenta() {
  ticket = null;
  carrito = [];
  pintarCatalogo();
  pintarBoleta();
  actualizarBotones();
}

// ---------------------------------------------------------------
// operacion 1: vender en la caja
// ---------------------------------------------------------------

// marcas de los productos que cambiaron entre dos estados
function marcarCambios(viejo, nuevo) {
  cambios = { oracle: [], mongo: [] };
  var i, campos;
  for (i = 0; i < nuevo.producto.length; i++) {
    campos = [];
    if (nuevo.producto[i].stock_actual !== viejo.producto[i].stock_actual) {
      campos.push('stock_actual');
    }
    if (nuevo.producto[i].precio_venta !== viejo.producto[i].precio_venta) {
      campos.push('precio_venta');
    }
    if (campos.length > 0) {
      cambios.oracle.push({ id: nuevo.producto[i].id, campos: campos });
    }
  }
  var antes = productosMongoDe(viejo.mongo);
  var ahora = productosMongoDe(nuevo.mongo);
  for (i = 0; i < ahora.length; i++) {
    campos = [];
    if (ahora[i].stock_actual !== antes[i].stock_actual) {
      campos.push('stock_actual');
    }
    if (ahora[i].precio_venta !== antes[i].precio_venta) {
      campos.push('precio_venta');
    }
    if (campos.length > 0) {
      cambios.mongo.push({ id: ahora[i].id_producto, campos: campos });
    }
  }
}

function cambioDe(lado, idProducto, campo) {
  var lista = cambios[lado];
  for (var i = 0; i < lista.length; i++) {
    if (lista[i].id === idProducto && lista[i].campos.indexOf(campo) !== -1) {
      return true;
    }
  }
  return false;
}

// la venta se cobra contra Oracle de verdad: el servidor corre el INSERT de
// la venta, el descuento del package y los INSERT de cada linea (los triggers
// validan alla y descuentan el stock); si un trigger rechaza, hace ROLLBACK
function cobrar() {
  if (ocupado || respaldo !== null || clienteElegido === null || carrito.length === 0 || ticket !== null) {
    return;
  }

  var cliente = buscarCliente(clienteElegido);
  var pago = document.getElementById('caja-pago').value;

  ocupado = true;
  actualizarBotones();

  llamar('/api/venta', { idCliente: cliente.id, pago: pago, items: carrito })
    .then(function (respuesta) {
      if (!respuesta.ok && !respuesta.pasos) {
        soloAviso(respuesta);
        return;
      }
      if (!respuesta.ok) {
        // un trigger rechazo la venta: el servidor ya revirtio todo
        correr(respuesta.pasos, function () {
          mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
        });
        return;
      }
      correr(respuesta.pasos, function () {
        respaldo = estado;
        estado = respuesta.estado;
        carrito = [];
        ticket = respuesta.ticket;
        marcarCambios(respaldo, estado);
        pintarTodo();
        mostrarAviso('pendiente', respuesta.aviso.texto);
      });
    })
    .catch(function () { falloDeRed(); });
}

// ---------------------------------------------------------------
// confirmar (COMMIT) y deshacer (ROLLBACK)
// ---------------------------------------------------------------

// confirmar: COMMIT de verdad en Oracle y el mismo movimiento con updateOne
// en MongoDB (alla no hay triggers, lo repite la aplicacion)
function confirmar() {
  if (ocupado || respaldo === null) {
    return;
  }
  var eraVenta = ticket !== null && ticket.estado === 'pendiente';

  ocupado = true;
  actualizarBotones();

  llamar('/api/confirmar', {})
    .then(function (respuesta) {
      if (!respuesta.ok && !respuesta.pasos) {
        soloAviso(respuesta);
        return;
      }
      if (!respuesta.ok) {
        correr(respuesta.pasos, function () {
          mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
        });
        return;
      }
      correr(respuesta.pasos, function () {
        marcarCambios(estado, respuesta.estado);
        estado = respuesta.estado;
        respaldo = null;
        if (eraVenta && ticket !== null) {
          ticket.estado = 'confirmada';
        }
        pintarTodo();
        mostrarAviso('ok', respuesta.aviso.texto);
      });
    })
    .catch(function () { falloDeRed(); });
}

// deshacer: ROLLBACK de verdad; MongoDB ni se entera
function deshacer() {
  if (ocupado || respaldo === null) {
    return;
  }

  ocupado = true;
  actualizarBotones();

  llamar('/api/deshacer', {})
    .then(function (respuesta) {
      if (!respuesta.ok && !respuesta.pasos) {
        soloAviso(respuesta);
        return;
      }
      if (!respuesta.ok) {
        correr(respuesta.pasos, function () {
          mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
        });
        return;
      }
      correr(respuesta.pasos, function () {
        marcarCambios(estado, respuesta.estado);
        estado = respuesta.estado;
        respaldo = null;
        ticket = null;
        pintarTodo();
        mostrarAviso('ok', respuesta.aviso.texto);
      });
    })
    .catch(function () { falloDeRed(); });
}

// ---------------------------------------------------------------
// operacion 2: reponer en la bodega
// ---------------------------------------------------------------

// reponer: UPDATE de verdad en Oracle (pendiente hasta el COMMIT)
function reponer(idProducto) {
  if (ocupado || respaldo !== null) {
    return;
  }
  var entrada = document.getElementById('reponer-' + idProducto);
  var unidades = Number(entrada.value);
  if (entrada.value === '' || isNaN(unidades) || unidades <= 0 || unidades !== Math.floor(unidades)) {
    mostrarAviso('error', 'Escribe cuantas unidades llegaron (un numero entero mayor que cero) y aprieta Reponer.');
    return;
  }

  ocupado = true;
  actualizarBotones();

  llamar('/api/reponer', { idProducto: idProducto, unidades: unidades })
    .then(function (respuesta) {
      if (!respuesta.ok && !respuesta.pasos) {
        soloAviso(respuesta);
        return;
      }
      if (!respuesta.ok) {
        correr(respuesta.pasos, function () {
          mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
        });
        return;
      }
      correr(respuesta.pasos, function () {
        respaldo = estado;
        estado = respuesta.estado;
        marcarCambios(respaldo, estado);
        pintarTodo();
        mostrarAviso('pendiente', respuesta.aviso.texto);
      });
    })
    .catch(function () { falloDeRed(); });
}

// ---------------------------------------------------------------
// operacion 3: cambiar precios por proveedor
// ---------------------------------------------------------------

// aplicarAlza: el CALL se ejecuta de verdad en Oracle. El procedimiento
// valida el proveedor y el porcentaje (excepciones propias ORA-20010/20011),
// hace el UPDATE masivo y los triggers de la bitacora; el servidor captura
// el DBMS_OUTPUT tal como lo mostraria sqlplus
function aplicarAlza() {
  if (ocupado || respaldo !== null) {
    return;
  }
  var idProveedor = Number(document.getElementById('precio-proveedor').value);
  var crudo = document.getElementById('precio-porcentaje').value.trim();

  ocupado = true;
  actualizarBotones();

  llamar('/api/alza', { idProveedor: idProveedor, pctTexto: crudo })
    .then(function (respuesta) {
      if (!respuesta.ok && !respuesta.pasos) {
        soloAviso(respuesta);
        return;
      }
      if (!respuesta.ok) {
        correr(respuesta.pasos, function () {
          mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
        });
        return;
      }
      correr(respuesta.pasos, function () {
        respaldo = estado;
        estado = respuesta.estado;
        marcarCambios(respaldo, estado);
        pintarTodo();
        mostrarAviso('pendiente', respuesta.aviso.texto);
      });
    })
    .catch(function () { falloDeRed(); });
}

// restablecer: el servidor corre el script castana-examen.sql contra Oracle
// (drops, creates y las 5 boletas) y recarga los JSON en MongoDB
function restablecer() {
  if (ocupado || respaldo !== null) {
    return;
  }
  if (!window.confirm('Volver a los datos del script? Se pierden las ventas y los cambios hechos en el sistema.')) {
    return;
  }

  ocupado = true;
  actualizarBotones();
  mostrarAviso('ok', 'Restableciendo: se corre el script castana-examen.sql en Oracle y se recargan los JSON en MongoDB. Toma unos segundos.');

  llamar('/api/restablecer', {})
    .then(function (respuesta) {
      if (!respuesta.ok && !respuesta.pasos) {
        soloAviso(respuesta);
        return;
      }
      if (!respuesta.ok) {
        correr(respuesta.pasos, function () {
          mostrarAviso(respuesta.aviso.tipo, respuesta.aviso.texto);
        });
        return;
      }
      correr(respuesta.pasos, function () {
        estado = respuesta.estado;
        respaldo = null;
        carrito = [];
        ticket = null;
        cambios = { oracle: [], mongo: [] };
        pintarTodo();
        mostrarAviso('ok', respuesta.aviso.texto);
      });
    })
    .catch(function () { falloDeRed(); });
}

// ---------------------------------------------------------------
// pintado general
// ---------------------------------------------------------------

function pintarTodo() {
  pintarChips();
  pintarCatalogo();
  pintarBoleta();
  pintarKpisBodega();
  pintarTablaBodega();
  pintarResumen();
  pintarProducto(textoBuscado);
  pintarMongo(textoBuscado);
  pintarListasReponer();
  pintarClientes();
  pintarKpisVentas();
  pintarVentas();
  pintarBitacora();

  // el aviso de que hay cambios sin confirmar va en el buscador de las bases
  document.getElementById('estado-bases').className =
    respaldo === null ? 'etiqueta pendiente oculto' : 'etiqueta pendiente';

  actualizarBotones();

  // despues de unos segundos se deja de pintar en amarillo lo que cambio
  window.clearTimeout(temporizadorCambios);
  temporizadorCambios = window.setTimeout(function () {
    cambios = { oracle: [], mongo: [] };
  }, 3000);
}

// ---------------------------------------------------------------
// pintado de la caja
// ---------------------------------------------------------------

function pintarOpcionesClientes() {
  var sel = document.getElementById('caja-cliente');
  sel.innerHTML = '';
  var inicial = elemento('option', '', '— elegir cliente —');
  inicial.value = '';
  sel.appendChild(inicial);
  for (var i = 0; i < clientes.length; i++) {
    var c = clientes[i];
    var suEdad = edad(c.fecha_nacimiento);
    var o = elemento('option', '', nombreCliente(c) + ' · ' + suEdad + ' años' + (suEdad < 18 ? ' (menor de edad)' : ''));
    o.value = c.id;
    sel.appendChild(o);
  }
}

function pintarChips() {
  var caja = document.getElementById('chips-categorias');
  caja.innerHTML = '';

  var opciones = [{ id: 0, nombre: 'Todas' }].concat(oracle.categoria);
  for (var i = 0; i < opciones.length; i++) {
    var cat = opciones[i];
    var cuantos = 0;
    for (var j = 0; j < estado.producto.length; j++) {
      if (cat.id === 0 || estado.producto[j].id_categoria === cat.id) {
        cuantos++;
      }
    }
    var chip = elemento('button', 'chip' + (filtroCategoria === cat.id ? ' activa' : ''), cat.nombre + ' (' + cuantos + ')');
    chip.type = 'button';
    chip.setAttribute('data-cat', cat.id);
    caja.appendChild(chip);
  }
}

function pintarCatalogo() {
  var caja = document.getElementById('catalogo');
  caja.innerHTML = '';

  for (var i = 0; i < estado.producto.length; i++) {
    var p = estado.producto[i];
    if (filtroCategoria !== 0 && p.id_categoria !== filtroCategoria) {
      continue;
    }
    var bajo = p.stock_actual < p.stock_minimo;
    var agotado = p.stock_actual <= 0;

    // cuantas unidades de este producto hay en la boleta
    var enBoleta = 0;
    for (var j = 0; j < carrito.length; j++) {
      if (carrito[j].id_producto === p.id) {
        enBoleta = carrito[j].cantidad;
      }
    }

    var clases = 'producto';
    if (bajo) { clases = clases + ' bajo'; }
    if (agotado) { clases = clases + ' agotado'; }
    if (enBoleta > 0) { clases = clases + ' elegido'; }
    if (cambioDe('oracle', p.id, 'stock_actual') || cambioDe('oracle', p.id, 'precio_venta')) {
      clases = clases + ' cambio';
    }

    var boton = elemento('button', clases);
    boton.type = 'button';
    boton.setAttribute('data-id', p.id);
    if (agotado) {
      boton.title = 'Sin stock: hay que reponer antes de vender';
    } else if (esAlcohol(p)) {
      boton.title = 'Categoria ' + buscarCategoria(p.id_categoria).nombre + ': exige mayor de edad';
    } else {
      boton.title = 'Categoria ' + buscarCategoria(p.id_categoria).nombre + ': no exige mayor de edad';
    }

    boton.appendChild(elemento('span', 'producto-nombre', p.nombre));
    boton.appendChild(elemento('span', 'producto-precio', '$' + formato(p.precio_venta)));
    boton.appendChild(elemento('span', 'producto-stock', 'stock ' + p.stock_actual + ' (min. ' + p.stock_minimo + ')'));

    var etiquetas = elemento('span', 'producto-etiquetas');
    if (esAlcohol(p)) {
      etiquetas.appendChild(elemento('span', 'etiqueta', '+18'));
    }
    if (bajo && !agotado) {
      etiquetas.appendChild(elemento('span', 'etiqueta reponer', 'REPONER'));
    }
    if (agotado) {
      etiquetas.appendChild(elemento('span', 'etiqueta reponer', 'AGOTADO'));
    }
    if (enBoleta > 0) {
      etiquetas.appendChild(elemento('span', 'etiqueta elegido', 'x' + enBoleta + ' en la boleta'));
    }
    boton.appendChild(etiquetas);

    caja.appendChild(boton);
  }
}

function pintarBoleta() {
  var caja = document.getElementById('boleta');
  var info = document.getElementById('info-cliente');
  var controles = document.getElementById('boleta-controles');
  var titulo = document.getElementById('titulo-boleta');
  caja.innerHTML = '';
  info.innerHTML = '';

  // con la boleta impresa en pantalla (pendiente o confirmada) no se edita
  if (ticket !== null) {
    titulo.textContent = 'Boleta N° ' + ticket.venta.id;
    controles.className = 'oculto';
    var cliente = buscarCliente(ticket.venta.id_cliente);
    info.appendChild(elemento('span', '', nombreCliente(cliente) + ' · ' + edad(cliente.fecha_nacimiento) + ' años'));
    caja.appendChild(armarTicket(ticket));
    return;
  }

  titulo.textContent = 'Boleta';
  controles.className = '';

  var elegido = clienteElegido === null ? null : buscarCliente(clienteElegido);
  if (elegido === null) {
    info.appendChild(elemento('span', '', 'Elige un cliente para armar la boleta.'));
  } else {
    var laEdad = edad(elegido.fecha_nacimiento);
    if (laEdad < 18) {
      info.appendChild(elemento('span', 'menor', nombreCliente(elegido) + ' · ' + laEdad + ' años (menor de edad)'));
    } else {
      info.appendChild(elemento('span', '', nombreCliente(elegido) + ' · ' + laEdad + ' años'));
    }
    var conDescuento = [];
    for (var d = 0; d < estado.producto.length; d++) {
      if (descuentoDe(estado.producto[d].id, elegido.id) > 0) {
        conDescuento.push(estado.producto[d].nombre);
      }
    }
    if (conDescuento.length > 0) {
      info.appendChild(elemento('span', 'con-descuento', ' · 8% de descuento en: ' + conDescuento.join(', ')));
    }
  }

  if (carrito.length === 0) {
    caja.appendChild(elemento('p', 'boleta-vacia', 'Boleta vacía: haz clic en los productos de la izquierda.'));
  }

  var total = 0;
  for (var i = 0; i < carrito.length; i++) {
    var linea = carrito[i];
    var p = productoPorId(linea.id_producto);
    var pct = elegido === null ? 0 : descuentoDe(p.id, elegido.id);
    var unitario = Math.round(p.precio_venta * (100 - pct) / 100);
    var sub = unitario * linea.cantidad;
    total = total + sub;

    var fila = elemento('div', 'boleta-linea');

    var infoLinea = elemento('div', 'boleta-info');
    infoLinea.appendChild(elemento('span', 'boleta-producto', p.nombre));
    var clasesUnitario = 'boleta-unitario';
    var textoUnitario = '$' + formato(unitario) + ' c/u';
    if (pct > 0) {
      clasesUnitario = clasesUnitario + ' descuento';
      textoUnitario = textoUnitario + ', con 8% de descuento';
    }
    if (linea.cantidad > p.stock_actual) {
      clasesUnitario = clasesUnitario + ' sin-stock';
      textoUnitario = textoUnitario + ' (quedan ' + p.stock_actual + ')';
    }
    infoLinea.appendChild(elemento('span', clasesUnitario, textoUnitario));
    if (elegido !== null && esAlcohol(p) && edad(elegido.fecha_nacimiento) < 18) {
      infoLinea.appendChild(elemento('span', 'aviso-menor', 'menor de edad: el trigger de alcohol va a rechazar esta línea'));
    }
    fila.appendChild(infoLinea);

    var cantidad = elemento('div', 'boleta-cantidad');
    var menos = elemento('button', 'chico menos', '-');
    menos.type = 'button';
    menos.setAttribute('data-id', p.id);
    var mas = elemento('button', 'chico mas', '+');
    mas.type = 'button';
    mas.setAttribute('data-id', p.id);
    cantidad.appendChild(menos);
    cantidad.appendChild(elemento('span', 'cantidad', linea.cantidad));
    cantidad.appendChild(mas);
    fila.appendChild(cantidad);

    fila.appendChild(elemento('span', 'boleta-subtotal', '$' + formato(sub)));
    caja.appendChild(fila);
  }

  if (carrito.length > 0) {
    var filaTotal = elemento('div', 'boleta-total');
    filaTotal.appendChild(elemento('span', '', 'TOTAL'));
    filaTotal.appendChild(elemento('span', '', '$' + formato(total)));
    caja.appendChild(filaTotal);
  }
}

// la boleta impresa que queda en pantalla despues de cobrar
function armarTicket(t) {
  var div = elemento('div', 'ticket');
  div.appendChild(elemento('p', 'ticket-titulo', 'BOTILLERÍA CASTAÑA'));
  div.appendChild(elemento('p', 'ticket-dato', 'BOLETA N° ' + t.venta.id));
  div.appendChild(elemento('p', 'ticket-dato', t.venta.fecha + ' · Caja 1'));
  div.appendChild(elemento('p', 'ticket-dato', 'Cliente: ' + nombreCliente(buscarCliente(t.venta.id_cliente))));
  div.appendChild(elemento('div', 'ticket-separador'));

  for (var i = 0; i < t.lineas.length; i++) {
    var l = t.lineas[i];
    var fila = elemento('div', 'ticket-linea');
    fila.appendChild(elemento('span', '', l.cantidad + ' x ' + l.nombre));
    fila.appendChild(elemento('span', '', '$' + formato(l.subtotal)));
    div.appendChild(fila);
    if (l.pct > 0) {
      var detalle = elemento('div', 'ticket-detalle descuento');
      detalle.appendChild(elemento('span', '', '$' + formato(l.unitario) + ' c/u'));
      detalle.appendChild(elemento('span', '', 'con ' + l.pct + '% de descuento'));
      div.appendChild(detalle);
    }
  }

  div.appendChild(elemento('div', 'ticket-separador'));
  var tot = elemento('div', 'ticket-total');
  tot.appendChild(elemento('span', '', 'TOTAL'));
  tot.appendChild(elemento('span', '', '$' + formato(t.venta.total)));
  div.appendChild(tot);
  div.appendChild(elemento('p', 'ticket-dato', 'Pago: ' + t.venta.metodo_pago + ' · Gracias por su compra'));

  if (t.estado === 'pendiente') {
    div.appendChild(elemento('p', 'ticket-estado pendiente', 'PENDIENTE en Oracle (sin COMMIT): confírmala o anúlala en la barra de arriba'));
  } else {
    div.appendChild(elemento('p', 'ticket-estado confirmada', 'CONFIRMADA · COMMIT · MongoDB quedó con el mismo stock'));
    var boton = elemento('button', 'boton secundario ticket-nueva', 'Nueva venta');
    boton.type = 'button';
    div.appendChild(boton);
  }
  return div;
}

// ---------------------------------------------------------------
// pintado de la bodega
// ---------------------------------------------------------------

function pintarKpisBodega() {
  var valorBodega = 0;
  var aReponer = 0;
  for (var i = 0; i < estado.producto.length; i++) {
    var p = estado.producto[i];
    valorBodega = valorBodega + p.stock_actual * p.precio_venta;
    if (p.stock_actual < p.stock_minimo) {
      aReponer++;
    }
  }
  var mongoDe = productosMongoDe(estado.mongo);
  var aReponerMongo = 0;
  for (var j = 0; j < mongoDe.length; j++) {
    if (mongoDe[j].stock_actual < mongoDe[j].stock_minimo) {
      aReponerMongo++;
    }
  }
  document.getElementById('num-productos').textContent = estado.producto.length;
  document.getElementById('num-bodega').textContent = '$' + formato(valorBodega);
  document.getElementById('num-reponer').textContent = aReponer;
  document.getElementById('num-reponer-mongo').textContent = aReponerMongo;
}

function pintarTablaBodega() {
  var cuerpo = document.getElementById('cuerpo-bodega');
  cuerpo.innerHTML = '';

  for (var i = 0; i < estado.producto.length; i++) {
    var p = estado.producto[i];
    var bajo = p.stock_actual < p.stock_minimo;
    var fila = elemento('tr', bajo ? 'fila-bajo-minimo' : '');

    fila.appendChild(elemento('td', 'numero', p.id));
    fila.appendChild(elemento('td', '', p.nombre));
    fila.appendChild(elemento('td', 'numero' + (cambioDe('oracle', p.id, 'stock_actual') ? ' cambio' : ''), p.stock_actual));
    fila.appendChild(elemento('td', 'numero', p.stock_minimo));

    // sugerencia: llegar al doble del minimo
    var celdaEntrada = elemento('td', 'celda-entrada');
    var entrada = elemento('input', 'reponer-entrada');
    entrada.type = 'text';
    entrada.id = 'reponer-' + p.id;
    entrada.size = 5;
    if (bajo) {
      entrada.value = p.stock_minimo * 2 - p.stock_actual;
    }
    celdaEntrada.appendChild(entrada);
    fila.appendChild(celdaEntrada);

    var celdaBoton = elemento('td');
    var boton = elemento('button', 'chico boton-reponer', 'Reponer');
    boton.type = 'button';
    boton.setAttribute('data-id', p.id);
    celdaBoton.appendChild(boton);
    fila.appendChild(celdaBoton);

    cuerpo.appendChild(fila);
  }
}

// resumen por categoria (lo mismo que imprime el bloque 2 en Oracle)
function pintarResumen() {
  var contenedor = document.getElementById('tabla-resumen');
  contenedor.innerHTML = '';

  var tabla = elemento('table');
  tabla.appendChild(elemento('caption', '', 'resumen por categoría (como el bloque 2 del script)'));

  var titulos = ['categoría', 'productos', 'críticos', 'valor en bodega'];
  var encabezado = elemento('thead');
  var filaT = elemento('tr');
  for (var t = 0; t < titulos.length; t++) {
    filaT.appendChild(elemento('th', t > 0 ? 'numero' : '', titulos[t]));
  }
  encabezado.appendChild(filaT);
  tabla.appendChild(encabezado);

  var cuerpo = elemento('tbody');
  var totalCriticos = 0;
  var totalValor = 0;
  for (var i = 0; i < oracle.categoria.length; i++) {
    var cat = oracle.categoria[i];
    var cuantos = 0;
    var criticos = 0;
    var valor = 0;
    for (var j = 0; j < estado.producto.length; j++) {
      var p = estado.producto[j];
      if (p.id_categoria !== cat.id) {
        continue;
      }
      cuantos++;
      valor = valor + p.stock_actual * p.precio_venta;
      if (p.stock_actual < p.stock_minimo) {
        criticos++;
      }
    }
    totalCriticos = totalCriticos + criticos;
    totalValor = totalValor + valor;

    var fila = elemento('tr');
    fila.appendChild(elemento('td', '', cat.nombre));
    fila.appendChild(elemento('td', 'numero', cuantos));
    fila.appendChild(elemento('td', 'numero', criticos));
    fila.appendChild(elemento('td', 'numero', '$' + formato(valor)));
    cuerpo.appendChild(fila);
  }

  var filaTotal = elemento('tr');
  filaTotal.appendChild(elemento('td', 'total', 'TOTAL'));
  filaTotal.appendChild(elemento('td', 'total numero', estado.producto.length));
  filaTotal.appendChild(elemento('td', 'total numero', totalCriticos));
  filaTotal.appendChild(elemento('td', 'total numero', '$' + formato(totalValor)));
  cuerpo.appendChild(filaTotal);

  tabla.appendChild(cuerpo);
  contenedor.appendChild(tabla);
}

// ---------------------------------------------------------------
// pintado de las dos bases (modulo Base de datos)
// ---------------------------------------------------------------

// arma una tabla con su caption, encabezados y filas
function armarTabla(nombreTabla, filas, titulos, campos, numeros) {
  var tabla = elemento('table');
  tabla.appendChild(elemento('caption', '', nombreTabla));

  var encabezado = elemento('thead');
  var filaTitulos = elemento('tr');
  for (var i = 0; i < titulos.length; i++) {
    filaTitulos.appendChild(elemento('th', numeros.indexOf(titulos[i]) !== -1 ? 'numero' : '', titulos[i]));
  }
  encabezado.appendChild(filaTitulos);
  tabla.appendChild(encabezado);

  var cuerpo = elemento('tbody');
  for (var j = 0; j < filas.length; j++) {
    var fila = elemento('tr');
    for (var k = 0; k < campos.length; k++) {
      fila.appendChild(elemento('td', numeros.indexOf(titulos[k]) !== -1 ? 'numero' : '', filas[j][campos[k]]));
    }
    cuerpo.appendChild(fila);
  }
  tabla.appendChild(cuerpo);

  return tabla;
}

function pintarCategoria() {
  var contenedor = document.getElementById('tabla-categoria');
  contenedor.innerHTML = '';
  var titulos = ['id', 'nombre', 'requiere_mayor_edad'];
  contenedor.appendChild(armarTabla('categoria', oracle.categoria, titulos, titulos, ['id']));
}

function pintarProveedor() {
  var contenedor = document.getElementById('tabla-proveedor');
  contenedor.innerHTML = '';
  var titulos = ['id', 'nombre', 'rut', 'telefono'];
  contenedor.appendChild(armarTabla('proveedor', oracle.proveedor, titulos, titulos, ['id']));
}

// tabla producto con el stock y los precios de ahora
function pintarProducto(texto) {
  var contenedor = document.getElementById('tabla-producto');
  contenedor.innerHTML = '';

  var visibles = [];
  for (var i = 0; i < estado.producto.length; i++) {
    var p = estado.producto[i];
    if (texto === '' || coincide(p.nombre, texto)) {
      visibles.push(p);
    }
  }

  var tabla = elemento('table');
  tabla.appendChild(elemento('caption', '', 'producto'));

  var titulos = ['id', 'nombre', 'categoría', 'proveedor', 'precio', 'stock', 'mínimo', 'estado'];
  var encabezado = elemento('thead');
  var filaT = elemento('tr');
  for (var t = 0; t < titulos.length; t++) {
    filaT.appendChild(elemento('th', titulos[t] === 'nombre' ? '' : 'numero', titulos[t]));
  }
  encabezado.appendChild(filaT);
  tabla.appendChild(encabezado);

  var cuerpo = elemento('tbody');
  for (var j = 0; j < visibles.length; j++) {
    var prod = visibles[j];
    var bajo = prod.stock_actual < prod.stock_minimo;
    var fila = elemento('tr', bajo ? 'fila-bajo-minimo' : '');

    var celdas = [
      { texto: prod.id, clase: 'numero' },
      { texto: prod.nombre, clase: '' },
      { texto: prod.id_categoria, clase: 'numero' },
      { texto: prod.id_proveedor, clase: 'numero' },
      { texto: formato(prod.precio_venta),
        clase: 'numero' + (cambioDe('oracle', prod.id, 'precio_venta') ? ' cambio' : '') },
      { texto: prod.stock_actual,
        clase: 'numero' + (cambioDe('oracle', prod.id, 'stock_actual') ? ' cambio' : '') },
      { texto: prod.stock_minimo, clase: 'numero' },
      { texto: bajo ? 'REPONER' : 'OK', clase: bajo ? 'reponer' : '' }
    ];
    for (var k = 0; k < celdas.length; k++) {
      fila.appendChild(elemento('td', celdas[k].clase, celdas[k].texto));
    }
    cuerpo.appendChild(fila);
  }
  tabla.appendChild(cuerpo);
  contenedor.appendChild(tabla);
}

function pintarMongo(texto) {
  var contenedor = document.getElementById('documentos-mongo');
  contenedor.innerHTML = '';

  for (var i = 0; i < estado.mongo.length; i++) {
    var proveedor = estado.mongo[i];

    // dentro del documento solo quedan los productos que coinciden
    var productos = [];
    for (var j = 0; j < proveedor.productos.length; j++) {
      if (texto === '' || coincide(proveedor.productos[j].nombre, texto)) {
        productos.push(proveedor.productos[j]);
      }
    }
    if (productos.length === 0) {
      continue;
    }

    // copia del documento con la lista de productos filtrada
    var copia = {};
    for (var campo in proveedor) {
      copia[campo] = proveedor[campo];
    }
    copia.productos = productos;

    var caja = elemento('div', 'caja-proveedor');
    caja.appendChild(elemento('h3', '', proveedor.nombre));
    var bloque = elemento('pre');
    bloque.innerHTML = documentoAHtml(copia);
    caja.appendChild(bloque);
    contenedor.appendChild(caja);
  }
}

// pasa el documento a JSON y marca en amarillo los campos que acaban de cambiar
function documentoAHtml(documento) {
  var lineas = JSON.stringify(documento, null, 2).split(NL);
  var html = [];
  var productoActual = null;
  var campos = ['stock_actual', 'precio_venta'];

  for (var i = 0; i < lineas.length; i++) {
    var linea = lineas[i];
    var marca = COMILLAS + '_id' + COMILLAS + ': ' + COMILLAS;
    if (linea.indexOf(marca) !== -1) {
      linea = conObjectId(linea, marca);
    }

    marca = COMILLAS + 'id_producto' + COMILLAS + ': ';
    var posicion = linea.indexOf(marca);
    if (posicion !== -1) {
      productoActual = Number(linea.substring(posicion + marca.length).split(',')[0]);
    }

    var marcado = false;
    for (var c = 0; c < campos.length; c++) {
      marca = COMILLAS + campos[c] + COMILLAS + ': ';
      if (productoActual !== null && linea.indexOf(marca) !== -1 &&
          cambioDe('mongo', productoActual, campos[c])) {
        marcado = true;
      }
    }

    var texto = escaparHtml(linea);
    if (marcado) {
      texto = '<span class=' + COMILLAS + 'cambio-linea' + COMILLAS + '>' + texto + '</span>';
    }
    html.push(texto);
  }
  return html.join(NL);
}

// muestra el _id como lo imprime mongosh: ObjectId('...')
function conObjectId(linea, marca) {
  var p = linea.indexOf(marca);
  var fin = linea.indexOf(COMILLAS, p + marca.length);
  var id = linea.substring(p + marca.length, fin);
  return linea.substring(0, p + marca.length - 1) + 'ObjectId(' + SIMPLE + id + SIMPLE + ')' +
         linea.substring(fin + 1);
}

// ---------------------------------------------------------------
// pintado de listas, clientes, ventas y bitacora
// ---------------------------------------------------------------

// los productos bajo minimo segun cada base
function pintarListasReponer() {
  var oracleLista = document.getElementById('reponer-oracle');
  var mongoLista = document.getElementById('reponer-mongo');
  oracleLista.innerHTML = '';
  mongoLista.innerHTML = '';

  var i;
  for (i = 0; i < estado.producto.length; i++) {
    var p = estado.producto[i];
    if (p.stock_actual < p.stock_minimo) {
      oracleLista.appendChild(elemento('li', '', p.nombre + ': stock ' + p.stock_actual + ' (mínimo ' + p.stock_minimo + ')'));
    }
  }
  if (oracleLista.children.length === 0) {
    oracleLista.appendChild(elemento('li', '', 'Ninguno: todo está sobre el mínimo.'));
  }

  // en mongo los productos viven dentro de cada proveedor
  var mongoDe = productosMongoDe(estado.mongo);
  for (i = 0; i < mongoDe.length; i++) {
    var m = mongoDe[i];
    if (m.stock_actual < m.stock_minimo) {
      mongoLista.appendChild(elemento('li', '', m.nombre + ': stock ' + m.stock_actual + ' (mínimo ' + m.stock_minimo + ')'));
    }
  }
  if (mongoLista.children.length === 0) {
    mongoLista.appendChild(elemento('li', '', 'Ninguno: todo está sobre el mínimo.'));
  }
}

// los clientes con su edad y el descuento que les da el package
function pintarClientes() {
  var contenedor = document.getElementById('tabla-clientes');
  contenedor.innerHTML = '';

  var tabla = elemento('table');
  tabla.appendChild(elemento('caption', '', 'cliente (edad de fn_verificar_mayoria_edad, descuento del package)'));

  var titulos = ['id', 'nombre', 'nacimiento', 'edad', 'puede comprar alcohol', '8% de descuento en'];
  var encabezado = elemento('thead');
  var filaT = elemento('tr');
  for (var t = 0; t < titulos.length; t++) {
    filaT.appendChild(elemento('th', (t === 0 || t === 2 || t === 3) ? 'numero' : '', titulos[t]));
  }
  encabezado.appendChild(filaT);
  tabla.appendChild(encabezado);

  var cuerpo = elemento('tbody');
  for (var i = 0; i < clientes.length; i++) {
    var c = clientes[i];
    var suEdad = edad(c.fecha_nacimiento);
    var conDescuento = [];
    for (var d = 0; d < estado.producto.length; d++) {
      if (descuentoDe(estado.producto[d].id, c.id) > 0) {
        conDescuento.push(estado.producto[d].nombre);
      }
    }

    var fila = elemento('tr');
    fila.appendChild(elemento('td', 'numero', c.id));
    fila.appendChild(elemento('td', '', nombreCliente(c)));
    fila.appendChild(elemento('td', 'numero', c.fecha_nacimiento));
    fila.appendChild(elemento('td', 'numero' + (suEdad < 18 ? ' reponer' : ''), suEdad));
    fila.appendChild(elemento('td', suEdad < 18 ? 'reponer' : '', suEdad >= 18 ? 'sí' : 'NO'));
    fila.appendChild(elemento('td', '', conDescuento.length > 0 ? conDescuento.join(', ') : '-'));
    cuerpo.appendChild(fila);
  }
  tabla.appendChild(cuerpo);
  contenedor.appendChild(tabla);
}

function pintarKpisVentas() {
  var total = 0;
  for (var i = 0; i < estado.ventas.length; i++) {
    total = total + estado.ventas[i].total;
  }
  document.getElementById('num-ventas').textContent = estado.ventas.length;
  document.getElementById('num-total-vendido').textContent = '$' + formato(total);
}

// todas las ventas, de la mas nueva a la mas antigua
function pintarVentas() {
  var caja = document.getElementById('lista-ventas');
  caja.innerHTML = '';

  for (var i = estado.ventas.length - 1; i >= 0; i--) {
    var v = estado.ventas[i];
    var cliente = buscarCliente(v.id_cliente);
    var hechaAqui = v.id > ventas.length;

    var tarjeta = elemento('div', 'venta-tarjeta' + (hechaAqui ? ' nueva' : ''));

    var encabezado = elemento('p', 'venta-titulo');
    encabezado.appendChild(elemento('span', '', 'Boleta ' + v.id));
    encabezado.appendChild(elemento('span', 'etiqueta', v.metodo_pago));
    tarjeta.appendChild(encabezado);
    tarjeta.appendChild(elemento('p', 'venta-cliente', nombreCliente(cliente) + ' · ' + v.fecha));

    if (v.detalle.length === 0) {
      tarjeta.appendChild(elemento('p', 'venta-nota', 'Sin detalle: el total se cargo a mano en el script.'));
    }
    for (var j = 0; j < v.detalle.length; j++) {
      var d = v.detalle[j];
      var lineaVenta = elemento('p', 'venta-linea');
      lineaVenta.appendChild(elemento('span', '', productoPorId(d.id_producto).nombre));
      lineaVenta.appendChild(elemento('span', 'venta-cantidad', 'x' + d.cantidad));
      lineaVenta.appendChild(elemento('span', 'venta-monto', '$' + formato(d.cantidad * d.precio_unitario)));
      tarjeta.appendChild(lineaVenta);
    }
    tarjeta.appendChild(elemento('p', 'venta-total', 'TOTAL BOLETA: $' + formato(v.total)));
    caja.appendChild(tarjeta);
  }
}

// la bitacora de precios, del registro mas nuevo al mas antiguo
function pintarBitacora() {
  var contenedor = document.getElementById('tabla-bitacora');
  contenedor.innerHTML = '';

  if (estado.bitacora.length === 0) {
    contenedor.appendChild(elemento('p', 'nota', 'Sin registros todavía: sube los precios de un proveedor y se llena sola.'));
    return;
  }

  var tabla = elemento('table', 'tabla-chica');
  tabla.appendChild(elemento('caption', '', 'bitacora_precios'));

  var titulos = ['id', 'fecha', 'nivel', 'producto', 'anterior', 'nuevo', 'usuario'];
  var encabezado = elemento('thead');
  var filaT = elemento('tr');
  for (var t = 0; t < titulos.length; t++) {
    filaT.appendChild(elemento('th', (t === 0 || t === 4 || t === 5) ? 'numero' : '', titulos[t]));
  }
  encabezado.appendChild(filaT);
  tabla.appendChild(encabezado);

  var cuerpo = elemento('tbody');
  for (var i = estado.bitacora.length - 1; i >= 0; i--) {
    var b = estado.bitacora[i];
    var esFila = b.nivel === 'FILA';
    var fila = elemento('tr', esFila ? '' : 'fila-sentencia');
    fila.appendChild(elemento('td', 'numero', b.id));
    fila.appendChild(elemento('td', '', b.fecha));
    fila.appendChild(elemento('td', '', b.nivel));
    fila.appendChild(elemento('td', 'numero', esFila ? b.id_producto : ''));
    fila.appendChild(elemento('td', 'numero', esFila ? '$' + formato(b.precio_anterior) : ''));
    fila.appendChild(elemento('td', 'numero', esFila ? '$' + formato(b.precio_nuevo) : ''));
    fila.appendChild(elemento('td', '', b.usuario));
    cuerpo.appendChild(fila);
  }
  tabla.appendChild(cuerpo);
  contenedor.appendChild(tabla);
}

iniciar();
