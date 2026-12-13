#!/bin/bash
# Precarga de Oracle: crea el usuario de la aplicacion (si no existe) y corre
# castana-examen.sql completo. Es idempotente: se puede volver a correr sobre
# el mismo volumen y el script deja la base como al partir.
set -u

echo "esperando a Oracle..."
until echo "quit" | sqlplus -L -s "sys/${ORACLE_PASSWORD}@oracle:1521/XEPDB1 as sysdba" >/dev/null 2>&1; do
  sleep 5
done
echo "oracle arriba: creando el usuario de la aplicacion (si ya existe, se avisa y se sigue)"

sqlplus -L -s /nolog <<SQL
CONNECT sys/${ORACLE_PASSWORD}@oracle:1521/XEPDB1 as sysdba
ALTER SESSION SET CONTAINER = XEPDB1
/
CREATE USER botilleria IDENTIFIED BY ${CLAVE_BOTILLERIA}
/
GRANT CONNECT, RESOURCE, CREATE VIEW TO botilleria
/
ALTER USER botilleria QUOTA UNLIMITED ON USERS
/
EXIT
SQL

echo "corriendo castana-examen.sql (los errores de DROP inicial y las pruebas con ORA- a proposito son normales)"
sqlplus -L -s /nolog <<SQL2
CONNECT botilleria/${CLAVE_BOTILLERIA}@oracle:1521/XEPDB1
@/codigo-oracle/castana-examen.sql
EXIT
SQL2

echo "CARGA LISTA: esquema botilleria cargado (9 productos, 5 ventas, packages y bitacora)."
