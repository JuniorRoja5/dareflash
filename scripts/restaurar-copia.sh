#!/usr/bin/env bash
# RESTAURAR UNA COPIA DE LA BASE DE DATOS en una base NUEVA (PBK). Un solo comando, desde el directorio
# del repositorio:
#
#   ./scripts/restaurar-copia.sh ultima                      la copia más reciente
#   ./scripts/restaurar-copia.sh 2026-12-10                  la de ese día (UTC)
#   ./scripts/restaurar-copia.sh ultima dareflash_nueva      y con el nombre de base que quieras
#
# Baja la copia de Bunny Storage, la descifra ENTERA (con la contraseña equivocada o un fichero alterado se
# para aquí, sin tocar ninguna base), la descomprime, la carga en una base NUEVA (nunca encima de una que
# exista, y nunca encima de la de la app), comprueba que cada tabla tiene las filas que tenía al hacer la
# copia y da permiso sobre ella al usuario de la app. Si algo falla a medias, borra la base nueva.
#
# Al terminar dice cómo cambiar la app a la base restaurada (ver también el README).
#
# Funciona también en un servidor NUEVO: necesita Docker, este repositorio y el .env
# (~/dareflash-config/.env). Si al .env le falta COPIAS_CLAVE, la pide por teclado (la del PAPEL): no se
# ve al escribirla, no va en la línea de órdenes y no se guarda en ningún sitio.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=imagenes-comun.sh
source scripts/imagenes-comun.sh

morir() {
  echo >&2
  echo "ERROR: $*" >&2
  exit 1
}

COPIA="${1:-}"
BD="${2:-}"
[ -n "$COPIA" ] || morir "dime qué copia: ./scripts/restaurar-copia.sh ultima   (o una fecha AAAA-MM-DD)"
[[ "$COPIA" == ultima || "$COPIA" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ || "$COPIA" =~ ^bd/ ]] \
  || morir "«$COPIA» no es «ultima», ni una fecha AAAA-MM-DD, ni el nombre de una copia (bd/…)."
[ -z "$BD" ] || [[ "$BD" =~ ^[A-Za-z0-9_]{1,64}$ ]] \
  || morir "«$BD» no vale como nombre de base (solo letras, números y _)."

ENV_FICHERO="${RESTAURAR_ENV:-$HOME/dareflash-config/.env}"
[ -f "$ENV_FICHERO" ] || morir "no está el .env en $ENV_FICHERO. Sin él no hay ni base de datos ni Bunny:
       recréalo primero (el runbook dice qué va en él)."

# La imagen: la de la versión EN MARCHA (la que sirve la web). En un servidor nuevo, sin nada en marcha,
# la del commit que hay en disco: el registro guarda las de todos los commits de main.
if ! SHA=$(sha_en_marcha 2>/dev/null); then
  SHA=$(git rev-parse HEAD)
  echo "==> La web no está en marcha: se usa la imagen de $SHA (el commit del disco)."
fi
asegurar_imagen worker "$SHA"

# La contraseña del cifrado: la del .env; si no está, por teclado. Se pasa al contenedor por VARIABLE
# heredada (`-e COPIAS_CLAVE`, sin valor): nunca aparece en la línea de órdenes.
EXTRA=()
if ! grep -Eq '^COPIAS_CLAVE=[0-9a-f]{40}[[:space:]]*$' "$ENV_FICHERO"; then
  echo "El .env no tiene COPIAS_CLAVE. Escribe la contraseña de las copias (la del papel, 40 caracteres;"
  echo "los espacios y guiones no cuentan, mayúsculas o minúsculas da igual). No se verá al escribirla."
  read -rsp "Contraseña: " CLAVE
  echo
  CLAVE=$(printf '%s' "$CLAVE" | tr -d ' \t-' | tr 'A-F' 'a-f')
  [[ "$CLAVE" =~ ^[0-9a-f]{40}$ ]] || morir "eso no son 40 caracteres hex (0-9 y a-f). Repítelo."
  export COPIAS_CLAVE="$CLAVE"
  unset CLAVE
  EXTRA=(-e COPIAS_CLAVE)
fi

echo "==> Restaurando «$COPIA»${BD:+ en la base «$BD»} con la imagen de $SHA"
# `run`: un contenedor de usar y tirar con la imagen del worker; `depends_on` arranca MariaDB si no lo
# estaba. El candado de las copias impide que coincida con la copia programada.
IMAGE_TAG="$SHA" "${COMPOSE[@]}" run --rm -T "${EXTRA[@]}" copias \
  node --conditions=react-server --import tsx scripts/copias.ts restaurar "$COPIA" ${BD:+"$BD"}
