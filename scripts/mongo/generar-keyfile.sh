#!/bin/bash
# Genera el keyfile que usan entre sí los miembros de MongoDB (autenticación interna).
#
#   bash scripts/mongo/generar-keyfile.sh
#
# Se corre UNA vez (en PC1) y el archivo resultante se copia IGUAL a las otras dos
# PCs, como el .env: si un miembro tiene un keyfile distinto, no entra al replica set.
# No se sube al repositorio (.gitignore ya ignora keyfile*).
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
DESTINO="$RAIZ/config/mongo/keyfile"

if [ -s "$DESTINO" ]; then
  echo "Ya existe $DESTINO; no se sobrescribe (bórralo a mano si quieres uno nuevo)."
  exit 0
fi

openssl rand -base64 756 > "$DESTINO"
chmod 400 "$DESTINO"
echo "Keyfile generado en $DESTINO"
echo "Cópialo a la misma ruta en PC2 y PC3, por ejemplo:"
echo "  scp $DESTINO usuario@PC2:$DESTINO"
