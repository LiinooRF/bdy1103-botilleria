# Botillería Castaña — BDY1103 (examen final)

Sistema de ventas de la botillería sobre dos bases de datos de verdad:
**Oracle XE** (SQL y PL/SQL: triggers, packages, procedimientos y funciones del
script `codigo-oracle/castana-examen.sql`) y **MongoDB** (catálogo de
proveedores y categorías con los JSON entregados), unidas por una aplicación
web (HTML/CSS/JS plano con un servidor en Node).

Todo corre en Docker con **precarga incluida**: el usuario de la aplicación, el
esquema completo y los datos se crean solos la primera vez.

## Requisitos

- Docker con el plugin `docker compose` (Docker Desktop o `docker-compose-plugin`)
- ~3 GB libres de RAM (el contenedor de Oracle está limitado a 2,2 GB)
- Puerto 8899 libre

## Cómo correrlo

```bash
docker compose up -d --build
```

La primera vez Oracle tarda **2 a 5 minutos** en inicializar; después los
servicios `init-oracle` e `init-mongo` cargan el esquema y los datos solos.
Puedes seguir el avance con:

```bash
docker compose logs -f init-oracle
```

Cuando muestre `CARGA LISTA`, abre la aplicación en:

**http://localhost:8899/**

El estado de las dos bases se verifica solo al cargar el script (9 productos,
5 ventas). Si quieres comprobarte a mano: en la caja, cobra una cerveza al
cliente "Pedrito" (11 años) y verás el `ORA-20001` real del trigger de alcohol.

## Qué hace cada servicio

| Servicio | Qué es |
|---|---|
| `oracle` | Oracle XE 21c (gvenzl/oracle-xe:21-slim), datos en el volumen `oracle-data` |
| `init-oracle` | Crea el usuario `botilleria` y corre `castana-examen.sql` completo |
| `mongo` | MongoDB 9, base `botilleria_db`, datos en el volumen `mongo-data` |
| `init-mongo` | Carga los JSON entregados (`proveedores` y `categorias`) |
| `web` | La aplicación: sirve la página y ejecuta cada operación en las dos bases |

La web mantiene **una sesión de Oracle con autocommit apagado**: cada venta o
alza de precios queda pendiente hasta apretar **Confirmar** (COMMIT) o
**Deshacer** (ROLLBACK); MongoDB solo se actualiza al confirmar (no tiene
triggers: lo hace la aplicación). El botón **Restablecer datos** vuelve a
correr el script completo y recarga los JSON, dejando las dos bases como al
partir.

## Claves

Las claves del stack están en `.env` y son **solo demo** (bases con datos
falsos dentro de contenedores locales). Se pueden cambiar antes del primer
arranque. El usuario de la aplicación es `botilleria`.

## Apagar y limpiar

```bash
docker compose down          # apaga todo, conserva los datos
docker compose down -v       # apaga y borra los datos (la próxima carga de nuevo)
```

## Estructura

```
web/              la página (index.html, app.js, estilos.css, datos.js)
web-servidor/     servidor Node que ejecuta las sentencias (oracledb + mongodb)
codigo-oracle/    castana-examen.sql: el esquema completo del proyecto
init/             scripts de precarga que usa docker compose
```
