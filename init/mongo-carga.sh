#!/bin/bash
# Precarga de MongoDB: los JSON entregados del proyecto, tal cual.
# --drop hace que sea idempotente (se puede volver a correr sin duplicar).
set -e

until mongosh --quiet "mongodb://mongo:27017/admin" --eval 'db.runCommand({ping: 1}).ok' >/dev/null 2>&1; do
  sleep 2
done

mongoimport --drop --uri "mongodb://mongo:27017/botilleria_db" \
  --collection proveedores --file /datos/botilleria_db.proveedores.json --jsonArray
mongoimport --drop --uri "mongodb://mongo:27017/botilleria_db" \
  --collection categorias --file /datos/botilleria_db.categorias.json --jsonArray

echo "CARGA LISTA: MongoDB con botilleria_db cargada desde los JSON entregados."
