-- =====================================================================
-- BOTILLERIA CASTANA - CODIGO COMPLETO
-- Taller de Base de Datos (BDY1103) - Examen final
--
-- PARCIAL 1: tablas, datos y bloques anonimos (RECORD, VARRAY,
--            cursores con parametros, loops anidados, excepciones)
-- PARCIAL 2: procedimiento con parametros, funcion de edad y triggers
-- PARTE 3 (nueva): packages, funcion sin parametros y bitacora de precios
--
-- Para correrlo completo: sqlplus botilleria/<clave>@<host>:1521/XEPDB1
--                          @castana_examen.sql
-- =====================================================================
SET SERVEROUTPUT ON;
SET LINESIZE 120;
SET PAGESIZE 60;

-- =====================================================================
-- PARCIAL 1
-- =====================================================================

-- ============================================================
-- PARTE 1: LA BASE DE DATOS (tablas y datos)
-- ============================================================

-- La primera vez estos DROP dan error porque las tablas todavia
-- no existen. Es normal, se sigue igual.
DROP TABLE detalle_venta;
DROP TABLE venta;
DROP TABLE producto;
DROP TABLE cliente;
DROP TABLE proveedor;
DROP TABLE categoria;

-- ------------------------------------------------------------
-- TABLAS
-- ------------------------------------------------------------
-- Nueva columna respecto de la entrega anterior: requiere_mayor_edad.
-- El trigger de control de alcohol del Parcial 2 la necesita para
-- saber si un producto exige mayoria de edad mirando su categoria
-- (antes el trigger tenia el producto 9 escrito a mano). En MongoDB
-- esta columna ya existia en la coleccion categorias.
CREATE TABLE categoria (
    id_categoria        NUMBER(4) PRIMARY KEY,
    nombre              VARCHAR2(40) NOT NULL,
    requiere_mayor_edad CHAR(1) DEFAULT 'N' NOT NULL
);

CREATE TABLE proveedor (
    id_proveedor NUMBER(4) PRIMARY KEY,
    rut          VARCHAR2(12) NOT NULL,
    nombre       VARCHAR2(60) NOT NULL,
    telefono     VARCHAR2(15)
);

CREATE TABLE producto (
    id_producto   NUMBER(6) PRIMARY KEY,
    nombre        VARCHAR2(60) NOT NULL,
    id_categoria  NUMBER(4) NOT NULL,
    id_proveedor  NUMBER(4) NOT NULL,
    precio_venta  NUMBER(8) NOT NULL,
    stock_actual  NUMBER(5) NOT NULL,
    stock_minimo  NUMBER(5) NOT NULL,
    CONSTRAINT fk_prod_cat  FOREIGN KEY (id_categoria) REFERENCES categoria(id_categoria),
    CONSTRAINT fk_prod_prov FOREIGN KEY (id_proveedor) REFERENCES proveedor(id_proveedor)
);

CREATE TABLE cliente (
    id_cliente       NUMBER(6) PRIMARY KEY,
    rut              VARCHAR2(12) NOT NULL,
    nombre           VARCHAR2(40) NOT NULL,
    apellido         VARCHAR2(40) NOT NULL,
    fecha_nacimiento DATE NOT NULL
);

CREATE TABLE venta (
    id_venta    NUMBER(8) PRIMARY KEY,
    fecha_venta DATE NOT NULL,
    id_cliente  NUMBER(6) NOT NULL,
    total       NUMBER(10),
    metodo_pago VARCHAR2(15),
    CONSTRAINT fk_venta_cli FOREIGN KEY (id_cliente) REFERENCES cliente(id_cliente)
);

CREATE TABLE detalle_venta (
    id_detalle      NUMBER(10) PRIMARY KEY,
    id_venta        NUMBER(8) NOT NULL,
    id_producto     NUMBER(6) NOT NULL,
    cantidad        NUMBER(4) NOT NULL,
    precio_unitario NUMBER(8) NOT NULL,
    subtotal        NUMBER(10),
    CONSTRAINT fk_det_venta FOREIGN KEY (id_venta)    REFERENCES venta(id_venta),
    CONSTRAINT fk_det_prod  FOREIGN KEY (id_producto) REFERENCES producto(id_producto)
);

-- ------------------------------------------------------------
-- DATOS
-- ------------------------------------------------------------
INSERT INTO categoria VALUES (1, 'Cerveza',   'S');
INSERT INTO categoria VALUES (2, 'Vino',      'S');
INSERT INTO categoria VALUES (3, 'Destilado', 'S');
INSERT INTO categoria VALUES (4, 'Bebida',    'N');

INSERT INTO proveedor VALUES (1, '96.100.200-1', 'Distribuidora Andina', '223456789');
INSERT INTO proveedor VALUES (2, '77.450.900-K', 'Vinos del Valle', '227778888');
INSERT INTO proveedor VALUES (3, '81.220.330-5', 'Comercial El Roble', '229991111');

-- id, nombre, categoria, proveedor, precio, stock, stock minimo
-- Los productos 3, 5 y 8 quedan bajo el minimo a proposito.
INSERT INTO producto VALUES (1, 'Cerveza Cristal',    1, 1,  1500, 60, 20);
INSERT INTO producto VALUES (2, 'Cerveza Corona',     1, 1,  2200, 25, 20);
INSERT INTO producto VALUES (3, 'Cerveza Kunstmann',  1, 1,  2800,  8, 12);
INSERT INTO producto VALUES (4, 'Vino Casillero',     2, 2,  5990, 30, 10);
INSERT INTO producto VALUES (5, 'Vino Gato Blanco',   2, 2,  3490,  6, 10);
INSERT INTO producto VALUES (6, 'Pisco Alto Carmen',  3, 3,  8990, 20,  6);
INSERT INTO producto VALUES (7, 'Whisky Johnnie Red', 3, 3, 15990,  9,  5);
INSERT INTO producto VALUES (8, 'Ron Havana Club',    3, 3, 12990,  4,  6);
INSERT INTO producto VALUES (9, 'Coca Cola 1.5L',     4, 1,  1990, 45, 15);

INSERT INTO cliente VALUES (1, '18.456.789-2', 'Camila',  'Rojas',   TO_DATE('12/03/1994','DD/MM/YYYY'));
INSERT INTO cliente VALUES (2, '19.111.222-3', 'Matias',  'Fuentes', TO_DATE('05/08/1996','DD/MM/YYYY'));
INSERT INTO cliente VALUES (3, '17.222.333-4', 'Andrea',  'Pizarro', TO_DATE('18/06/1990','DD/MM/YYYY'));

-- Tres ventas con su detalle
INSERT INTO venta VALUES (1, SYSDATE - 10, 1, 0, 'EFECTIVO');
INSERT INTO detalle_venta VALUES (1, 1, 1, 6, 1500, NULL);
INSERT INTO detalle_venta VALUES (2, 1, 4, 2, 5990, NULL);

INSERT INTO venta VALUES (2, SYSDATE - 5, 3, 0, 'DEBITO');
INSERT INTO detalle_venta VALUES (3, 2, 6, 2, 8990, NULL);
INSERT INTO detalle_venta VALUES (4, 2, 7, 1, 15990, NULL);

INSERT INTO venta VALUES (3, SYSDATE - 1, 2, 0, 'EFECTIVO');
INSERT INTO detalle_venta VALUES (5, 3, 2, 4, 2200, NULL);
INSERT INTO detalle_venta VALUES (6, 3, 9, 3, 1990, NULL);

-- Se calculan los subtotales y los totales
UPDATE detalle_venta SET subtotal = cantidad * precio_unitario;

UPDATE venta v
SET total = (SELECT SUM(d.subtotal) FROM detalle_venta d WHERE d.id_venta = v.id_venta);

COMMIT;

-- ============================================================
-- PARTE 2: BLOQUE 1 - CURSOR + RECORD + NO_DATA_FOUND + e_hay_criticos
-- ============================================================

DECLARE
    -- ---- RECORD: una estructura hecha por nosotros ----
    TYPE r_producto IS RECORD (
        nombre VARCHAR2(60),
        stock  NUMBER,
        minimo NUMBER
    );
    v_prod r_producto;

    -- ---- CURSOR CON ARGUMENTO ----
    CURSOR c_productos (cp_categoria NUMBER) IS
        SELECT nombre, stock_actual, stock_minimo
        FROM producto
        WHERE id_categoria = cp_categoria
        ORDER BY nombre;

    -- Cambiando este numero se revisa otra categoria.
    -- Con un 9 se prueba la excepcion NO_DATA_FOUND.
    v_id_categoria NUMBER := 1;

    v_categoria categoria.nombre%TYPE;
    v_criticos  NUMBER := 0;

    -- ---- EXCEPCION PERSONALIZADA ----
    e_hay_criticos EXCEPTION;
BEGIN
    -- Si la categoria no existe, aca salta NO_DATA_FOUND
    SELECT nombre INTO v_categoria
    FROM categoria
    WHERE id_categoria = v_id_categoria;

    DBMS_OUTPUT.PUT_LINE('--- STOCK DE ' || UPPER(v_categoria) || ' ---');

    OPEN c_productos(v_id_categoria);
    LOOP
        FETCH c_productos INTO v_prod;
        EXIT WHEN c_productos%NOTFOUND;

        IF v_prod.stock <= v_prod.minimo THEN
            v_criticos := v_criticos + 1;
            DBMS_OUTPUT.PUT_LINE(RPAD(v_prod.nombre, 22) ||
                                 'stock ' || v_prod.stock ||
                                 ' (minimo ' || v_prod.minimo || ')  <-- REPONER');
        ELSE
            DBMS_OUTPUT.PUT_LINE(RPAD(v_prod.nombre, 22) ||
                                 'stock ' || v_prod.stock || '  OK');
        END IF;
    END LOOP;
    CLOSE c_productos;

    -- Levantamos la excepcion nuestra a proposito
    IF v_criticos > 0 THEN
        RAISE e_hay_criticos;
    END IF;

    DBMS_OUTPUT.PUT_LINE('Toda la categoria tiene stock suficiente.');

EXCEPTION
    -- Excepcion personalizada
    WHEN e_hay_criticos THEN
        DBMS_OUTPUT.PUT_LINE('AVISO: hay ' || v_criticos ||
                             ' producto(s) bajo el minimo. Hay que pedir.');

    -- Excepcion default de Oracle
    WHEN NO_DATA_FOUND THEN
        DBMS_OUTPUT.PUT_LINE('La categoria ' || v_id_categoria || ' no existe.');

    WHEN OTHERS THEN
        IF c_productos%ISOPEN THEN
            CLOSE c_productos;
        END IF;
        DBMS_OUTPUT.PUT_LINE('Error: ' || SQLERRM);
END;
/


-- ============================================================
-- PARTE 3: BLOQUE 2 - VARRAY + RECORD + ZERO_DIVIDE + e_lista_vacia
-- ============================================================

DECLARE
    -- ---- VARRAY: una lista de largo fijo ----
    TYPE va_categorias IS VARRAY(5) OF NUMBER;

    -- La categoria 5 no existe, sirve para provocar el ZERO_DIVIDE
    v_revisar va_categorias := va_categorias(1, 2, 3, 5);

    -- ---- RECORD con el resumen de cada categoria ----
    TYPE r_resumen IS RECORD (
        cuantos  NUMBER,
        criticos NUMBER,
        valor    NUMBER
    );
    v_res r_resumen;

    -- ---- CURSOR CON ARGUMENTO ----
    CURSOR c_inventario (cp_categoria NUMBER) IS
        SELECT stock_actual, stock_minimo, precio_venta
        FROM producto
        WHERE id_categoria = cp_categoria;

    v_stock  NUMBER;
    v_minimo NUMBER;
    v_precio NUMBER;
    v_pct    NUMBER;

    -- ---- EXCEPCION PERSONALIZADA ----
    e_lista_vacia EXCEPTION;
BEGIN
    IF v_revisar.COUNT = 0 THEN
        RAISE e_lista_vacia;
    END IF;

    DBMS_OUTPUT.PUT_LINE('--- RESUMEN POR CATEGORIA ---');

    -- Recorremos el VARRAY
    FOR i IN 1 .. v_revisar.COUNT LOOP

        v_res.cuantos  := 0;
        v_res.criticos := 0;
        v_res.valor    := 0;

        OPEN c_inventario(v_revisar(i));
        LOOP
            FETCH c_inventario INTO v_stock, v_minimo, v_precio;
            EXIT WHEN c_inventario%NOTFOUND;

            v_res.cuantos := v_res.cuantos + 1;
            v_res.valor   := v_res.valor + (v_stock * v_precio);

            IF v_stock <= v_minimo THEN
                v_res.criticos := v_res.criticos + 1;
            END IF;
        END LOOP;
        CLOSE c_inventario;

        -- Si la categoria no tiene productos, v_res.cuantos es 0
        -- y esta division tira ZERO_DIVIDE.
        BEGIN
            v_pct := ROUND(v_res.criticos / v_res.cuantos * 100, 1);

            DBMS_OUTPUT.PUT_LINE('Categoria ' || v_revisar(i) || ': ' ||
                                 v_res.cuantos || ' productos, ' ||
                                 v_res.criticos || ' criticos (' || v_pct || '%), ' ||
                                 '$' || v_res.valor || ' en bodega');
        EXCEPTION
            -- Excepcion default de Oracle
            WHEN ZERO_DIVIDE THEN
                DBMS_OUTPUT.PUT_LINE('Categoria ' || v_revisar(i) ||
                                     ': no tiene productos cargados.');
        END;

    END LOOP;

EXCEPTION
    -- Excepcion personalizada
    WHEN e_lista_vacia THEN
        DBMS_OUTPUT.PUT_LINE('El VARRAY vino vacio, no hay nada que revisar.');

    WHEN OTHERS THEN
        IF c_inventario%ISOPEN THEN
            CLOSE c_inventario;
        END IF;
        DBMS_OUTPUT.PUT_LINE('Error: ' || SQLERRM);
END;
/


-- ============================================================
-- PARTE 4: BLOQUE 3 - CURSORES ANIDADOS + TOO_MANY_ROWS + e_sin_ventas
-- ============================================================

DECLARE
    -- ---- RECORD para los datos de la boleta ----
    TYPE r_boleta IS RECORD (
        id      NUMBER,
        fecha   DATE,
        cliente VARCHAR2(80),
        total   NUMBER
    );
    v_boleta r_boleta;

    -- ---- CURSOR DE AFUERA, con dos argumentos ----
    CURSOR c_ventas (cp_desde DATE, cp_hasta DATE) IS
        SELECT v.id_venta,
               v.fecha_venta,
               c.nombre || ' ' || c.apellido,
               v.total
        FROM venta v
        JOIN cliente c ON c.id_cliente = v.id_cliente
        WHERE v.fecha_venta BETWEEN cp_desde AND cp_hasta
        ORDER BY v.fecha_venta;

    -- ---- CURSOR DE ADENTRO, recibe el id de la venta ----
    CURSOR c_detalle (cp_venta NUMBER) IS
        SELECT p.nombre, d.cantidad, d.subtotal
        FROM detalle_venta d
        JOIN producto p ON p.id_producto = d.id_producto
        WHERE d.id_venta = cp_venta;

    v_desde   DATE := SYSDATE - 30;
    v_hasta   DATE := SYSDATE;
    v_total   NUMBER := 0;
    v_boletas NUMBER := 0;
    v_prueba  NUMBER;

    -- ---- EXCEPCION PERSONALIZADA ----
    e_sin_ventas EXCEPTION;
BEGIN
    DBMS_OUTPUT.PUT_LINE('--- VENTAS DE LOS ULTIMOS 30 DIAS ---');

    OPEN c_ventas(v_desde, v_hasta);
    LOOP
        FETCH c_ventas INTO v_boleta;
        EXIT WHEN c_ventas%NOTFOUND;

        v_boletas := v_boletas + 1;
        v_total   := v_total + v_boleta.total;

        DBMS_OUTPUT.PUT_LINE('Boleta ' || v_boleta.id || ' | ' ||
                             TO_CHAR(v_boleta.fecha, 'DD/MM/YYYY') || ' | ' ||
                             v_boleta.cliente);

        -- Cursor de adentro: se abre una vez por cada venta
        FOR reg IN c_detalle(v_boleta.id) LOOP
            DBMS_OUTPUT.PUT_LINE('   ' || RPAD(reg.nombre, 22) ||
                                 'x' || reg.cantidad ||
                                 ' = $' || reg.subtotal);
        END LOOP;

        DBMS_OUTPUT.PUT_LINE('   TOTAL BOLETA: $' || v_boleta.total);
    END LOOP;
    CLOSE c_ventas;

    -- Si no hubo ninguna venta, levantamos la excepcion nuestra
    IF v_boletas = 0 THEN
        RAISE e_sin_ventas;
    END IF;

    DBMS_OUTPUT.PUT_LINE('=== ' || v_boletas || ' boletas | TOTAL $' ||
                         v_total || ' ===');

    -- Este SELECT trae mas de una fila y la guarda en una sola
    -- variable, por eso salta TOO_MANY_ROWS.
    SELECT id_venta INTO v_prueba FROM venta;

EXCEPTION
    -- Excepcion personalizada
    WHEN e_sin_ventas THEN
        DBMS_OUTPUT.PUT_LINE('No hubo ventas en el periodo.');

    -- Excepcion default de Oracle
    WHEN TOO_MANY_ROWS THEN
        DBMS_OUTPUT.PUT_LINE('OK - salto TOO_MANY_ROWS: el SELECT INTO ' ||
                             'trajo mas de una venta.');

    WHEN OTHERS THEN
        IF c_ventas%ISOPEN THEN
            CLOSE c_ventas;
        END IF;
        DBMS_OUTPUT.PUT_LINE('Error: ' || SQLERRM);
END;
/

-- =====================================================================
-- PARCIAL 2
-- =====================================================================

-- Se vuelve a cargar todo, ahora con Pedrito (11 anios) y una quinta
-- venta de Andrea Pizarro con 12 Cerveza Cristal, que es la que activa
-- el descuento del 8% del package.
DROP TABLE detalle_venta;
DROP TABLE venta;
DROP TABLE producto;
DROP TABLE cliente;
DROP TABLE proveedor;
DROP TABLE categoria;

-- El procedimiento de la entrega anterior tenia el nombre con error
-- de tipeo (pr_acutalizar...). No se vuelve a crear: el nuevo viene
-- mas abajo con el nombre corregido. La primera vez este DROP da
-- error, es normal.
DROP PROCEDURE pr_acutalizar_precios_por_proveedor;

-- TABLAS

CREATE TABLE categoria (
    id_categoria        NUMBER(4) PRIMARY KEY,
    nombre              VARCHAR2(40) NOT NULL,
    requiere_mayor_edad CHAR(1) DEFAULT 'N' NOT NULL
);

CREATE TABLE proveedor (
    id_proveedor NUMBER(4) PRIMARY KEY,
    rut          VARCHAR2(12) NOT NULL,
    nombre       VARCHAR2(60) NOT NULL,
    telefono     VARCHAR2(15)
);

CREATE TABLE producto (
    id_producto   NUMBER(6) PRIMARY KEY,
    nombre        VARCHAR2(60) NOT NULL,
    id_categoria  NUMBER(4) NOT NULL,
    id_proveedor  NUMBER(4) NOT NULL,
    precio_venta  NUMBER(8) NOT NULL,
    stock_actual  NUMBER(5) NOT NULL,
    stock_minimo  NUMBER(5) NOT NULL,
    CONSTRAINT fk_prod_cat  FOREIGN KEY (id_categoria) REFERENCES categoria(id_categoria),
    CONSTRAINT fk_prod_prov FOREIGN KEY (id_proveedor) REFERENCES proveedor(id_proveedor)
);

CREATE TABLE cliente (
    id_cliente       NUMBER(6) PRIMARY KEY,
    rut              VARCHAR2(12) NOT NULL,
    nombre           VARCHAR2(40) NOT NULL,
    apellido         VARCHAR2(40) NOT NULL,
    fecha_nacimiento DATE NOT NULL
);

CREATE TABLE venta (
    id_venta    NUMBER(8) PRIMARY KEY,
    fecha_venta DATE NOT NULL,
    id_cliente  NUMBER(6) NOT NULL,
    total       NUMBER(10),
    metodo_pago VARCHAR2(15),
    CONSTRAINT fk_venta_cli FOREIGN KEY (id_cliente) REFERENCES cliente(id_cliente)
);

CREATE TABLE detalle_venta (
    id_detalle      NUMBER(10) PRIMARY KEY,
    id_venta        NUMBER(8) NOT NULL,
    id_producto     NUMBER(6) NOT NULL,
    cantidad        NUMBER(4) NOT NULL,
    precio_unitario NUMBER(8) NOT NULL,
    subtotal        NUMBER(10),
    CONSTRAINT fk_det_venta FOREIGN KEY (id_venta)    REFERENCES venta(id_venta),
    CONSTRAINT fk_det_prod  FOREIGN KEY (id_producto) REFERENCES producto(id_producto)
);

-- DATOS

INSERT INTO categoria VALUES (1, 'Cerveza',   'S');
INSERT INTO categoria VALUES (2, 'Vino',      'S');
INSERT INTO categoria VALUES (3, 'Destilado', 'S');
INSERT INTO categoria VALUES (4, 'Bebida',    'N');

INSERT INTO proveedor VALUES (1, '96.100.200-1', 'Distribuidora Andina', '223456789');
INSERT INTO proveedor VALUES (2, '77.450.900-K', 'Vinos del Valle', '227778888');
INSERT INTO proveedor VALUES (3, '81.220.330-5', 'Comercial El Roble', '229991111');

-- id, nombre, categoria, proveedor, precio, stock, stock minimo
-- Los productos 3, 5 y 8 quedan bajo el minimo a proposito.
INSERT INTO producto VALUES (1, 'Cerveza Cristal',    1, 1,  1500, 60, 20);
INSERT INTO producto VALUES (2, 'Cerveza Corona',     1, 1,  2200, 25, 20);
INSERT INTO producto VALUES (3, 'Cerveza Kunstmann',  1, 1,  2800,  8, 12);
INSERT INTO producto VALUES (4, 'Vino Casillero',     2, 2,  5990, 30, 10);
INSERT INTO producto VALUES (5, 'Vino Gato Blanco',   2, 2,  3490,  6, 10);
INSERT INTO producto VALUES (6, 'Pisco Alto Carmen',  3, 3,  8990, 20,  6);
INSERT INTO producto VALUES (7, 'Whisky Johnnie Red', 3, 3, 15990,  9,  5);
INSERT INTO producto VALUES (8, 'Ron Havana Club',    3, 3, 12990,  4,  6);
INSERT INTO producto VALUES (9, 'Coca Cola 1.5L',     4, 1,  1990, 45, 15);

INSERT INTO cliente VALUES (1, '18.456.789-2', 'Camila',  'Rojas',   TO_DATE('12/03/1994','DD/MM/YYYY'));
INSERT INTO cliente VALUES (2, '19.111.222-3', 'Matias',  'Fuentes', TO_DATE('05/08/1996','DD/MM/YYYY'));
INSERT INTO cliente VALUES (3, '17.222.333-4', 'Andrea',  'Pizarro', TO_DATE('18/06/1990','DD/MM/YYYY'));
INSERT INTO cliente VALUES (4, '25.999.888-7', 'Pedrito', 'Gonzalez', TO_DATE('15/08/2015', 'DD/MM/YYYY'));


-- Tres ventas con su detalle
INSERT INTO venta VALUES (1, SYSDATE - 10, 1, 0, 'EFECTIVO');
INSERT INTO detalle_venta VALUES (1, 1, 1, 6, 1500, NULL);
INSERT INTO detalle_venta VALUES (2, 1, 4, 2, 5990, NULL);

INSERT INTO venta VALUES (2, SYSDATE - 5, 3, 0, 'DEBITO');
INSERT INTO detalle_venta VALUES (3, 2, 6, 2, 8990, NULL);
INSERT INTO detalle_venta VALUES (4, 2, 7, 1, 15990, NULL);

INSERT INTO venta VALUES (3, SYSDATE - 1, 2, 0, 'EFECTIVO');
INSERT INTO detalle_venta VALUES (5, 3, 2, 4, 2200, NULL);
INSERT INTO detalle_venta VALUES (6, 3, 9, 3, 1990, NULL);

INSERT INTO venta (id_venta, fecha_venta, id_cliente, total, metodo_pago)
VALUES (4, SYSDATE - 1, 4, 4300, 'DEBITO');

-- Venta 5 (nueva): Andrea Pizarro se lleva 12 Cerveza Cristal.
-- Con 12 unidades pasa el umbral de 10 del package y aparece el
-- descuento del 8% que en la entrega anterior nunca se daba.
INSERT INTO venta VALUES (5, SYSDATE - 2, 3, 0, 'EFECTIVO');
INSERT INTO detalle_venta VALUES (7, 5, 1, 12, 1500, NULL);

-- Se calculan los subtotales y los totales.
-- Ahora con NVL: antes este UPDATE dejaba el total de la venta 4 en
-- NULL (no tiene detalle), botando los 4300 que traia.
UPDATE detalle_venta SET subtotal = cantidad * precio_unitario;

UPDATE venta v
SET total = NVL((SELECT SUM(d.subtotal) FROM detalle_venta d WHERE d.id_venta = v.id_venta), v.total);

COMMIT;

-- ============================================================
-- PROCEDIMIENTO CON PARAMETROS: pr_actualizar_precios_por_proveedor
--
-- Necesidad del negocio: cuando un proveedor sube sus precios, hay
-- que reflejarlo en todos sus productos de una sola vez (los del
-- proveedor 1 son 4 productos).
--
-- Recibe el proveedor y el porcentaje. Corrige dos problemas de la
-- version anterior: el nombre con error de tipeo, y que dividia en
-- vez de multiplicar (con 5% BAJABA el precio). Tampoco hace COMMIT:
-- quien llama decide si lo deja o lo revierte.
-- ============================================================
CREATE OR REPLACE PROCEDURE pr_actualizar_precios_por_proveedor (
    p_id_proveedor IN NUMBER,
    p_porcentaje   IN NUMBER
) IS
    -- Excepcion propia del procedimiento
    e_porcentaje_invalido EXCEPTION;

    v_nombre    proveedor.nombre%TYPE;
    v_cambiados NUMBER := 0;
BEGIN
    -- El proveedor tiene que existir. Si no existe, este SELECT
    -- levanta NO_DATA_FOUND (excepcion predefinida de Oracle).
    SELECT nombre
    INTO   v_nombre
    FROM   proveedor
    WHERE  id_proveedor = p_id_proveedor;

    -- El porcentaje se valida a mano: si esta fuera de rango se
    -- levanta la excepcion propia.
    IF p_porcentaje IS NULL OR p_porcentaje <= 0 OR p_porcentaje > 100 THEN
        RAISE e_porcentaje_invalido;
    END IF;

    DBMS_OUTPUT.PUT_LINE('--- PRECIOS DEL PROVEEDOR: ' || v_nombre || ' ---');
    FOR r IN (SELECT nombre, precio_venta
              FROM producto
              WHERE id_proveedor = p_id_proveedor
              ORDER BY nombre) LOOP
        DBMS_OUTPUT.PUT_LINE(RPAD(r.nombre, 25) || '$' || r.precio_venta);
    END LOOP;

    -- Un solo UPDATE procesa todos los productos del proveedor
    -- (informacion masiva) y SQL%ROWCOUNT dice cuantos cambiaron.
    UPDATE producto
    SET    precio_venta = ROUND(precio_venta * (1 + p_porcentaje / 100))
    WHERE  id_proveedor = p_id_proveedor;
    v_cambiados := SQL%ROWCOUNT;

    DBMS_OUTPUT.PUT_LINE('Se actualizaron ' || v_cambiados || ' producto(s) con un alza del ' ||
                         p_porcentaje || '%:');
    FOR r IN (SELECT nombre, precio_venta
              FROM producto
              WHERE id_proveedor = p_id_proveedor
              ORDER BY nombre) LOOP
        DBMS_OUTPUT.PUT_LINE(RPAD(r.nombre, 25) || '$' || r.precio_venta);
    END LOOP;

    -- Sin COMMIT: el que llama decide. En las pruebas de abajo se
    -- revierte con ROLLBACK para no dejar precios cambiados.

EXCEPTION
    WHEN NO_DATA_FOUND THEN
        RAISE_APPLICATION_ERROR(-20010,
            'El proveedor ' || p_id_proveedor || ' no existe.');
    WHEN e_porcentaje_invalido THEN
        RAISE_APPLICATION_ERROR(-20011,
            'El porcentaje debe ser un numero entre 0 y 100.');
    WHEN OTHERS THEN
        RAISE_APPLICATION_ERROR(-20012, 'Error inesperado: ' || SQLERRM);
END pr_actualizar_precios_por_proveedor;
/

-- ------------------------------------------------------------
-- PRUEBAS DEL PROCEDIMIENTO
-- Por que estos datos: el proveedor 1 (Distribuidora Andina) es el
-- que mas productos tiene (4: Cristal, Corona, Kunstmann y la Coca
-- Cola), asi que se ve bien que un solo llamado procese varios
-- productos. El 10% es facil de verificar a mano (1500 -> 1650).
-- ------------------------------------------------------------
-- Prueba 1: llamado desde un bloque PL/SQL (asi lo usaria otro
-- programa de la botilleria, por ejemplo el menu del cajero).
BEGIN
    pr_actualizar_precios_por_proveedor(1, 10);
END;
/
-- Se revierte para que las pruebas siguientes partan de los precios base.
ROLLBACK;

-- Prueba 2: llamado desde SQL con CALL (asi lo llamaria una
-- aplicacion externa que solo habla SQL).
CALL pr_actualizar_precios_por_proveedor(1, 10);
ROLLBACK;

-- Prueba 3: proveedor que no existe (99). Tiene que fallar con
-- ORA-20010, asi se ve que valida antes de tocar nada.
CALL pr_actualizar_precios_por_proveedor(99, 10);

-- Prueba 4: porcentaje fuera de rango (150). Tiene que fallar con
-- ORA-20011, la excepcion propia del procedimiento.
CALL pr_actualizar_precios_por_proveedor(1, 150);

-- ============================================================
-- FUNCION CON PARAMETROS: fn_verificar_mayoria_edad
--
-- Necesidad del negocio: el control de la ley de alcohol no es
-- "este producto", es "este cliente". La funcion entrega la edad y
-- los triggers la usan. Devuelve -1 si el cliente no existe y -2
-- ante cualquier error.
-- ============================================================
CREATE OR REPLACE FUNCTION fn_verificar_mayoria_edad (p_id_cliente NUMBER)
RETURN NUMBER IS
    v_fecha_nac DATE;
    v_edad      NUMBER;
BEGIN
    --Saca fecha para calcular edad
    SELECT
    fecha_nacimiento
    INTO
    v_fecha_nac
    FROM cliente
    WHERE id_cliente = p_id_cliente;

    v_edad := TRUNC(MONTHS_BETWEEN(SYSDATE, v_fecha_nac) / 12);
    RETURN v_edad;

EXCEPTION
    -- Si el ID de cliente ingresado no existe
    WHEN NO_DATA_FOUND THEN
        RETURN -1;
    WHEN OTHERS THEN
        RETURN -2;
END;
/

-- ------------------------------------------------------------
-- PRUEBA DE LA FUNCION EN SQL (sobre las 4 filas de clientes de una
-- vez: informacion masiva). Por que estos datos: los tres primeros
-- son adultos y Pedrito nacio en 2015, o sea hoy tiene 11 anios, que
-- es justo el caso que el trigger tiene que bloquear.
-- ------------------------------------------------------------
SELECT id_cliente, nombre, apellido, fn_verificar_mayoria_edad(id_cliente) AS edad
FROM cliente
ORDER BY id_cliente;

-- Y el caso del cliente que no existe (99): la funcion avisa con -1
-- en vez de reventar.
SELECT fn_verificar_mayoria_edad(99) AS cliente_inexistente FROM dual;

-- ============================================================
-- TRIGGER 1 (nivel de FILA): trg_control_venta_alcohol
--
-- Necesidad del negocio: ley de alcohol, no vender a menores de 18.
-- Antes de aceptar un detalle de venta revisa la edad del cliente
-- de esa venta usando fn_verificar_mayoria_edad.
--
-- Correccion respecto de la entrega anterior: el producto 9 (Coca
-- Cola) estaba escrito a mano adentro. Ahora se mira la columna
-- requiere_mayor_edad de la categoria del producto, asi cualquier
-- bebida analcoholica nueva queda cubierta sin tocar el trigger.
--
-- Codigo de error -20001..-20003: propios de este trigger (los de
-- la entrega anterior se repetian con los del trigger de stock).
-- ============================================================
CREATE OR REPLACE TRIGGER trg_control_venta_alcohol
BEFORE INSERT ON detalle_venta
FOR EACH ROW
DECLARE
    v_id_cliente venta.id_cliente%TYPE;
    v_edad       NUMBER;
    v_exige      CHAR(1);
BEGIN
    -- Se mira la categoria del producto: si no exige mayoria de
    -- edad, se vende sin revision (la Coca Cola pasa por aca, igual
    -- que cualquier bebida analcoholica que se agregue despues).
    BEGIN
        SELECT c.requiere_mayor_edad
        INTO   v_exige
        FROM   producto p
        JOIN   categoria c ON c.id_categoria = p.id_categoria
        WHERE  p.id_producto = :NEW.id_producto;
    EXCEPTION
        WHEN NO_DATA_FOUND THEN
            RAISE_APPLICATION_ERROR(-20003,
                'VENTA DENEGADA: el producto no existe.');
    END;

    IF v_exige = 'N' THEN
        RETURN;
    END IF;

    -- Se busca al duenio de la venta para revisar su edad
    SELECT id_cliente
    INTO   v_id_cliente
    FROM   venta
    WHERE  id_venta = :NEW.id_venta;

    v_edad := fn_verificar_mayoria_edad(v_id_cliente);

    IF v_edad = -1 THEN
        RAISE_APPLICATION_ERROR(-20002,
            'VENTA DENEGADA: el cliente de la venta no se encuentra registrado.');
    ELSIF v_edad = -2 THEN
        RAISE_APPLICATION_ERROR(-20003,
            'ERROR: fallo inesperado al validar la edad del cliente.');
    ELSIF v_edad < 18 THEN
        RAISE_APPLICATION_ERROR(-20001,
            'VENTA DENEGADA: el producto es alcohol y el cliente es menor de edad (' ||
            v_edad || ' anios).');
    END IF;
END;
/

-- ============================================================
-- TRIGGER 2 (nivel de FILA): trg_control_stock_venta
--
-- Necesidad del negocio: no aceptar una venta que la bodega no
-- puede despachar. Revisa la cantidad, que el producto exista y
-- que haya stock; si todo pasa, descuenta el stock en el mismo
-- INSERT (asi la tabla producto queda siempre al dia).
-- Codigos propios: -20004, -20005 y -20006.
-- ============================================================
CREATE OR REPLACE TRIGGER trg_control_stock_venta
BEFORE INSERT ON detalle_venta
FOR EACH ROW
DECLARE
    v_stock producto.stock_actual%TYPE;
BEGIN
    IF :NEW.cantidad <= 0 THEN
        RAISE_APPLICATION_ERROR(
            -20004,
            'Error: la cantidad debe ser mayor que cero.'
        );
    END IF;

    SELECT stock_actual
    INTO v_stock
    FROM producto
    WHERE id_producto = :NEW.id_producto
    FOR UPDATE;

    IF v_stock < :NEW.cantidad THEN
        RAISE_APPLICATION_ERROR(
            -20005,
            'Venta rechazada: stock insuficiente.'
        );
    END IF;

    UPDATE producto
    SET stock_actual = stock_actual - :NEW.cantidad
    WHERE id_producto = :NEW.id_producto;

EXCEPTION
    WHEN NO_DATA_FOUND THEN
        RAISE_APPLICATION_ERROR(
            -20006,
            'Error: el producto no existe.'
        );
END;
/

-- ------------------------------------------------------------
-- PRUEBAS DE LOS DOS TRIGGERS
-- Cada prueba ocupa su propio id_detalle y termina en ROLLBACK, asi
-- ninguna deja datos pegados (en la entrega anterior se usaban los
-- id 7 y 8 dos veces y quedaban filas y stock cambiados).
-- Los precios van con el precio real de cada producto.
-- ------------------------------------------------------------

-- Prueba 1 (trigger de alcohol): Cerveza Corona a Pedrito en su
-- venta 4. Corona es alcohol (categoria Cerveza) y Pedrito tiene 11
-- anios: tiene que bloquearse con ORA-20001.
INSERT INTO detalle_venta (id_detalle, id_venta, id_producto, cantidad, precio_unitario, subtotal)
VALUES (20, 4, 2, 1, 2200, 2200);
ROLLBACK;

-- Prueba 2 (los dos triggers): Coca Cola a Pedrito en su venta 4.
-- La Coca es de la categoria Bebida, que no exige mayoria de edad,
-- asi que un menor SI la puede comprar; el stock baja de 45 a 44.
SELECT stock_actual AS stock_coca_antes FROM producto WHERE id_producto = 9;
INSERT INTO detalle_venta (id_detalle, id_venta, id_producto, cantidad, precio_unitario, subtotal)
VALUES (21, 4, 9, 1, 1990, 1990);
SELECT stock_actual AS stock_coca_despues FROM producto WHERE id_producto = 9;
ROLLBACK;

-- Prueba 3 (trigger de stock): 10 Ron Havana Club a Camila en su
-- venta 1. Camila es adulta, asi que el de alcohol no reclama; pero
-- el stock es 4 y se piden 10: ORA-20005.
INSERT INTO detalle_venta (id_detalle, id_venta, id_producto, cantidad, precio_unitario, subtotal)
VALUES (22, 1, 8, 10, 12990, 129900);
ROLLBACK;

-- Prueba 4 (trigger de stock): cantidad 0 en un detalle. El trigger
-- la corta de inmediato con ORA-20004: no tiene sentido despachar
-- una venta vacia.
INSERT INTO detalle_venta (id_detalle, id_venta, id_producto, cantidad, precio_unitario, subtotal)
VALUES (23, 1, 1, 0, 1500, 0);
ROLLBACK;

-- Prueba 5 (trigger de stock): producto 99, que no existe. El
-- SELECT INTO no encuentra nada y sale con ORA-20006.
INSERT INTO detalle_venta (id_detalle, id_venta, id_producto, cantidad, precio_unitario, subtotal)
VALUES (24, 1, 99, 1, 1500, 1500);
ROLLBACK;

-- =====================================================================
-- PARTE 3 (nueva para el examen): funcion sin parametros, packages
-- con rutina privada y bitacora de precios con triggers a nivel de
-- fila y de sentencia.
-- =====================================================================

-- ============================================================
-- FUNCION SIN PARAMETROS: fn_valor_inventario
--
-- Necesidad del negocio: saber cuanto vale la bodega a precio de
-- venta en cualquier momento (por ejemplo, para el seguro o para
-- decidir si conviene traer mas mercaderia). No necesita datos de
-- entrada porque revisa TODO el inventario.
-- ============================================================
CREATE OR REPLACE FUNCTION fn_valor_inventario
RETURN NUMBER IS
    v_valor NUMBER := 0;
BEGIN
    SELECT NVL(SUM(stock_actual * precio_venta), 0)
    INTO   v_valor
    FROM   producto;

    RETURN v_valor;
END fn_valor_inventario;
/

-- ------------------------------------------------------------
-- PRUEBAS DE LA FUNCION
-- Valor esperado calculado a mano con los 9 productos base:
-- 60x1500 + 25x2200 + 8x2800 + 30x5990 + 6x3490 + 20x8990
-- + 9x15990 + 4x12990 + 45x1990 = 833260.
-- ------------------------------------------------------------

-- Prueba 1: desde SQL, como usaria el dueno en un reporte.
SELECT fn_valor_inventario AS valor_inventario FROM dual;

-- Prueba 2: desde otro programa PL/SQL, con un umbral de ejemplo
-- de $800.000 (el numero real lo define el dueno) para decidir si
-- hay que reponer.
DECLARE
    v_valor  NUMBER;
    v_umbral NUMBER := 800000;
BEGIN
    v_valor := fn_valor_inventario;

    IF v_valor >= v_umbral THEN
        DBMS_OUTPUT.PUT_LINE('Inventario valorizado en $' || v_valor ||
                             ': por sobre el umbral de $' || v_umbral || '.');
    ELSE
        DBMS_OUTPUT.PUT_LINE('Inventario valorizado en $' || v_valor ||
                             ': bajo el umbral de $' || v_umbral || ', hay que reponer.');
    END IF;
END;
/

-- ============================================================
-- PACKAGE 1: pkg_botilleria
--
-- Necesidad del negocio: el cajero necesita consultar un producto
-- (precio y stock) y ver si el cliente tiene descuento, sin saber
-- como se calcula. El package junta esas operaciones en un solo
-- lugar y esconde los detalles.
--
-- Miembros publicos (van en el spec): consultar_producto,
-- consultar_cliente y funcion_descuento_cliente.
-- Miembro privado (solo en el cuerpo): unidades_compradas, que es
-- la que hace la consulta de unidades compradas y la usan las
-- operaciones publicas. Desde afuera NO se puede llamar.
--
-- Correcciones respecto de la entrega anterior: al spec le faltaba
-- la barra "/" de termino, asi que en sqlplus el spec y el cuerpo
-- se pegaban y el package quedaba inservible.
-- ============================================================
CREATE OR REPLACE PACKAGE pkg_botilleria AS

    PROCEDURE consultar_producto(
        p_id_producto IN NUMBER
    );

    PROCEDURE consultar_cliente;

    FUNCTION funcion_descuento_cliente(
        p_id_producto IN NUMBER,
        p_id_cliente  IN NUMBER
    ) RETURN NUMBER;

    -- unidades_compradas NO va aca a proposito: es privada.

END pkg_botilleria;
/

CREATE OR REPLACE PACKAGE BODY pkg_botilleria IS

    -- --------------------------------------------------------
    -- Rutina PRIVADA del paquete: no esta en el spec, solo la
    -- pueden usar las operaciones de este cuerpo. Cuenta cuantas
    -- unidades de un producto compro un cliente en todas sus
    -- ventas. La funcion de descuento la usa para decidir el 8%.
    -- --------------------------------------------------------
    FUNCTION unidades_compradas(
        p_id_producto IN NUMBER,
        p_id_cliente  IN NUMBER
    ) RETURN NUMBER IS
        v_unidades NUMBER;
    BEGIN
        SELECT NVL(SUM(d.cantidad), 0) -- NVL: cliente sin compras da 0, no NULL
        INTO   v_unidades
        FROM   venta v
        JOIN   detalle_venta d ON d.id_venta = v.id_venta
        WHERE  v.id_cliente = p_id_cliente
          AND  d.id_producto = p_id_producto;

        RETURN v_unidades;
    END unidades_compradas;

    -- --------------------------------------------------------
    -- Operacion publica: ficha de un producto para el cajero
    -- --------------------------------------------------------
    PROCEDURE consultar_producto(
        p_id_producto IN NUMBER
    ) AS
        v_nombre producto.nombre%TYPE;
        v_precio producto.precio_venta%TYPE;
        v_stock  producto.stock_actual%TYPE;
    BEGIN
        SELECT nombre, precio_venta, stock_actual
        INTO v_nombre, v_precio, v_stock
        FROM producto
        WHERE id_producto = p_id_producto;

        DBMS_OUTPUT.PUT_LINE('Producto: ' || v_nombre);
        DBMS_OUTPUT.PUT_LINE('Precio: $' || v_precio);
        DBMS_OUTPUT.PUT_LINE('Stock: ' || v_stock);

    EXCEPTION
        WHEN NO_DATA_FOUND THEN
            DBMS_OUTPUT.PUT_LINE('No existe el producto indicado.');
    END consultar_producto;

    -- --------------------------------------------------------
    -- Operacion publica sin parametros: muestra el cliente de
    -- turno (id 1). Limitacion conocida: el id va fijado adentro,
    -- en una version siguiente se puede recibir por parametro.
    -- --------------------------------------------------------
    PROCEDURE consultar_cliente AS
        v_rut      cliente.rut%TYPE;
        v_nombre   cliente.nombre%TYPE;
        v_apellido cliente.apellido%TYPE;
    BEGIN
        SELECT rut, nombre, apellido
        INTO v_rut, v_nombre, v_apellido
        FROM cliente
        WHERE id_cliente = 1;

        DBMS_OUTPUT.PUT_LINE('RUT: ' || v_rut);
        DBMS_OUTPUT.PUT_LINE('Nombre: ' || v_nombre);
        DBMS_OUTPUT.PUT_LINE('Apellido: ' || v_apellido);

    EXCEPTION
        WHEN NO_DATA_FOUND THEN
            DBMS_OUTPUT.PUT_LINE('No existe ese cliente con ese ID');
    END consultar_cliente;

    -- --------------------------------------------------------
    -- Operacion publica: si el cliente compro mas de 10 unidades
    -- del producto, tiene 8% de descuento. Usa la rutina privada.
    -- --------------------------------------------------------
    FUNCTION funcion_descuento_cliente(
        p_id_producto IN NUMBER,
        p_id_cliente  IN NUMBER
    ) RETURN NUMBER AS
    BEGIN
        IF unidades_compradas(p_id_producto, p_id_cliente) > 10 THEN
            RETURN 8;
        ELSE
            RETURN 0;
        END IF;
    END funcion_descuento_cliente;

END pkg_botilleria;
/

-- ------------------------------------------------------------
-- PRUEBAS DEL PACKAGE
-- ------------------------------------------------------------

-- Prueba 1: desde otro programa PL/SQL (lo que haria el sistema
-- de caja). El producto 4 es el Vino Casillero.
BEGIN
    pkg_botilleria.consultar_producto(4);
END;
/

-- Prueba 2: el procedimiento sin parametros.
BEGIN
    pkg_botilleria.consultar_cliente;
END;
/

-- Prueba 3: la funcion de descuento desde SQL, sobre las 9 filas
-- de producto de una vez (informacion masiva). Se pregunta por el
-- cliente 3 (Andrea), que compro 12 Cerveza Cristal en la venta 5:
-- el 8% solo tiene que aparecer en la Cristal. En la entrega
-- anterior nadie superaba las 10 unidades y el 8% nunca aparecia.
SELECT p.id_producto, p.nombre,
       pkg_botilleria.funcion_descuento_cliente(p.id_producto, 3) AS pct_descuento
FROM producto p
ORDER BY p.id_producto;

-- Prueba 4: la rutina PRIVADA no se puede llamar desde afuera.
-- Este SELECT falla a proposito con PLS-00302, porque
-- unidades_compradas no esta en el spec del paquete.
SELECT pkg_botilleria.unidades_compradas(1, 3) AS unidades FROM dual;

-- Prueba 5: la funcion de descuento usada dentro de otro programa:
-- el precio final de la Cerveza Cristal para Andrea (8%) y para
-- Camila (0%, compro 6).
DECLARE
    v_descuento    NUMBER;
    v_precio       NUMBER;
    v_precio_final NUMBER;
BEGIN
    DBMS_OUTPUT.PUT_LINE('--- CERVEZA CRISTAL: PRECIO CON DESCUENTO ---');

    v_descuento := pkg_botilleria.funcion_descuento_cliente(1, 3);
    SELECT precio_venta INTO v_precio FROM producto WHERE id_producto = 1;
    v_precio_final := ROUND(v_precio * (1 - v_descuento / 100));
    DBMS_OUTPUT.PUT_LINE('Andrea:  original $' || v_precio ||
                         ' | descuento ' || v_descuento || '% | final $' || v_precio_final);

    v_descuento := pkg_botilleria.funcion_descuento_cliente(1, 1);
    v_precio_final := ROUND(v_precio * (1 - v_descuento / 100));
    DBMS_OUTPUT.PUT_LINE('Camila:  original $' || v_precio ||
                         ' | descuento ' || v_descuento || '% | final $' || v_precio_final);
END;
/

-- ============================================================
-- PACKAGE 2: pkg_proveedor_categoria
--
-- Necesidad del negocio: para hacer pedidos hay que ver la
-- mezcla de proveedores, categorias y productos de una sola vez
-- (el listado completo), y contar cuantos productos tiene una
-- categoria.
-- ============================================================
CREATE OR REPLACE PACKAGE pkg_proveedor_categoria AS
    PROCEDURE consulta_proveedor_por_cat;
    FUNCTION funcionTotalProductos(
        p_id_categoria in NUMBER
    ) RETURN NUMBER;
END pkg_proveedor_categoria;
/

CREATE OR REPLACE PACKAGE BODY pkg_proveedor_categoria IS
    PROCEDURE consulta_proveedor_por_cat AS
        CURSOR c_info IS
            SELECT
                proveedor.nombre AS nombre_proveedor,
                categoria.nombre AS nombre_categoria,
                producto.nombre AS nombre_producto,
                producto.precio_venta
            FROM producto producto
            JOIN proveedor proveedor
                ON producto.id_proveedor = proveedor.id_proveedor
            JOIN categoria categoria
                ON producto.ID_CATEGORIA = categoria.ID_CATEGORIA
            ORDER BY proveedor.nombre, categoria.nombre, producto.nombre;

    BEGIN
        DBMS_OUTPUT.PUT_LINE('LISTA DE PROVEEDORES, CATEGORIAS Y PRODUCTOS');

        FOR iterar IN c_info LOOP
            DBMS_OUTPUT.PUT_LINE(
                'Proveedor: ' || iterar.nombre_proveedor ||
                ' Categoria: ' || iterar.nombre_categoria ||
                ' Producto: ' || iterar.nombre_producto ||
                ' Precio: $' || iterar.PRECIO_VENTA
            );
        END LOOP;

    EXCEPTION
        WHEN OTHERS THEN
            DBMS_OUTPUT.PUT_LINE('ERROR: ' || SQLERRM);
    END consulta_proveedor_por_cat;

    FUNCTION funcionTotalProductos(
        p_id_categoria IN NUMBER
    ) return number as
        v_total NUMBER;
        BEGIN
            SELECT COUNT(*)
                INTO v_total
            from PRODUCTO
                where ID_CATEGORIA = p_id_categoria;
            return v_total;
        END   funcionTotalProductos;
END pkg_proveedor_categoria;
/

-- ------------------------------------------------------------
-- PRUEBAS DEL PACKAGE 2
-- La categoria 1 (Cerveza) tiene 3 productos.
-- ------------------------------------------------------------
BEGIN
    pkg_proveedor_categoria.consulta_proveedor_por_cat;
END;
/

DECLARE
    v_total_producto NUMBER;
BEGIN
    v_total_producto := pkg_proveedor_categoria.funcionTotalProductos(1);
    DBMS_OUTPUT.PUT_LINE('Total de categoria (productos): ' || v_total_producto);
END;
/

-- ============================================================
-- TRIGGER A NIVEL DE SENTENCIA Y DE FILA: bitacora de precios
--
-- Necesidad del negocio: cada vez que cambia un precio hay que
-- dejar registro (quien, cuando, de cuanto a cuanto) para revisar
-- despues. Dos triggers sobre el mismo evento muestran la
-- diferencia entre los dos niveles:
--   - trg_bitacora_precio_fila: una vez POR CADA producto cambiado
--     y guarda el antes y el despues (:OLD y :NEW).
--   - trg_bitacora_precio_sentencia: UNA sola vez por cada UPDATE
--     de precio, aunque cambie 0, 1 o 40 productos. No puede ver
--     :NEW ni :OLD.
-- ============================================================

DROP TABLE bitacora_precios;
DROP SEQUENCE seq_bitacora;

CREATE TABLE bitacora_precios (
    id_bitacora     NUMBER(10) PRIMARY KEY,
    fecha           DATE DEFAULT SYSDATE NOT NULL,
    nivel           VARCHAR2(10) NOT NULL,
    id_producto     NUMBER(6),
    precio_anterior NUMBER(8),
    precio_nuevo    NUMBER(8),
    usuario         VARCHAR2(30) DEFAULT USER
);

COMMENT ON TABLE bitacora_precios IS
    'Registro de cambios de precio. nivel = FILA (una por producto) o SENTENCIA (una por UPDATE).';

CREATE SEQUENCE seq_bitacora START WITH 1 INCREMENT BY 1;

CREATE OR REPLACE TRIGGER trg_bitacora_precio_fila
AFTER UPDATE OF precio_venta ON producto
FOR EACH ROW
BEGIN
    INSERT INTO bitacora_precios
        (id_bitacora, nivel, id_producto, precio_anterior, precio_nuevo)
    VALUES
        (seq_bitacora.NEXTVAL, 'FILA', :NEW.id_producto,
         :OLD.precio_venta, :NEW.precio_venta);
END;
/

CREATE OR REPLACE TRIGGER trg_bitacora_precio_sentencia
AFTER UPDATE OF precio_venta ON producto
BEGIN
    INSERT INTO bitacora_precios
        (id_bitacora, nivel)
    VALUES
        (seq_bitacora.NEXTVAL, 'SENTENCIA');
END;
/

-- ------------------------------------------------------------
-- PRUEBAS DE LOS DOS NIVELES
-- Por que estos datos: la categoria 1 (Cerveza) tiene justo 3
-- productos, el Gato Blanco es 1 solo producto, y el proveedor 99
-- no existe (UPDATE que no alcanza ninguna fila). Asi quedan las
-- tres situaciones: 3 filas, 1 fila y 0 filas. Cada prueba termina
-- con ROLLBACK para partir limpio.
-- ------------------------------------------------------------

-- Prueba A: UPDATE de 3 productos a la vez (5% de alza).
-- Esperado: 3 registros FILA y 1 registro SENTENCIA.
UPDATE producto
SET precio_venta = ROUND(precio_venta * 1.05)
WHERE id_categoria = 1;

SELECT nivel, COUNT(*) AS registros FROM bitacora_precios GROUP BY nivel ORDER BY nivel;
ROLLBACK;

-- Prueba B: UPDATE de UN producto (Gato Blanco 3490 -> 3590).
-- Esperado: 1 registro FILA y 1 registro SENTENCIA.
UPDATE producto
SET precio_venta = 3590
WHERE id_producto = 5;

SELECT nivel, COUNT(*) AS registros FROM bitacora_precios GROUP BY nivel ORDER BY nivel;
ROLLBACK;

-- Prueba C: UPDATE que NO alcanza ninguna fila (proveedor 99).
-- Esperado: 0 registros FILA y 1 registro SENTENCIA.
-- Este es el caso que solo un trigger de sentencia puede registrar.
UPDATE producto
SET precio_venta = precio_venta * 2
WHERE id_proveedor = 99;

SELECT nivel, COUNT(*) AS registros FROM bitacora_precios GROUP BY nivel ORDER BY nivel;
ROLLBACK;

-- Prueba D: integracion. El procedimiento pr_actualizar_precios_
-- por_proveedor hace su propio UPDATE de precios (los 4 productos
-- del proveedor 1) y la bitacora se llena sola: el procedimiento
-- no sabe que la bitacora existe, los triggers hacen el resto.
-- Esperado: 4 registros FILA y 1 registro SENTENCIA.
CALL pr_actualizar_precios_por_proveedor(1, 10);

SELECT nivel, COUNT(*) AS registros FROM bitacora_precios GROUP BY nivel ORDER BY nivel;
ROLLBACK;

-- Como quedan las tablas al final: datos base, bitacora vacia
-- (todas las pruebas se revierten).
SELECT COUNT(*) AS productos FROM producto;
SELECT COUNT(*) AS ventas FROM venta;
SELECT COUNT(*) AS registros_bitacora FROM bitacora_precios;

-- FIN DEL SCRIPT
