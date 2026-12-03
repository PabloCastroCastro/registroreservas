#!/bin/bash
# Copia de seguridad diaria de producción (infrastructure/README.md, "Copias de seguridad").
#
#   ./backup.sh
#
# 1. Base de datos: mysqldump de casademiranda, comprobado antes de darlo por bueno, en
#    $BACKUP_DIR/casademiranda-AAAAMMDD-HHMMSS.sql.gz
# 2. Ficheros que no están en git: .env, password.json, facturas y check-in, en
#    $BACKUP_DIR/ficheros-AAAAMMDD-HHMMSS.tgz
# 3. Rotación: de cada tipo conserva la última copia de cada uno de los últimos 7 días,
#    4 semanas y 6 meses.
# 4. Espacio en disco: avisa si quedan menos de BACKUP_MIN_LIBRE_GB (5 por defecto).
#
# Lo ejecuta un cron diario que lo apunta todo en $BACKUP_DIR/backup.log. Los fallos salen con
# «ERROR» y los avisos con «AVISO». El PC se trae las copias con traer-copias.ps1: así hay una
# copia fuera de la tarjeta SD.
#
# Las copias contienen datos personales y, juntos, .env y password.json dan acceso a todos los
# secretos: el directorio y los ficheros solo son legibles por el usuario.

set -euo pipefail
umask 077

INFRA="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
BACKUP_DIR=${BACKUP_DIR:-$HOME/backups/registroreservas}
MINIMO_GB=${BACKUP_MIN_LIBRE_GB:-5}
DIARIAS=7
SEMANALES=4
MENSUALES=6

registro() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1"
}

error() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERROR: $1" >&2
    rm -f "$BACKUP_DIR"/*.parcial
    exit 1
}

copia_bd() {
    local archivo="$BACKUP_DIR/casademiranda-$MARCA.sql.gz"
    local temporal="$archivo.parcial"
    # La contraseña se lee dentro del contenedor: no hace falta leer el .env
    # shellcheck disable=SC2016
    (cd "$INFRA" && docker compose exec -T db sh -c \
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --routines --triggers --events --set-gtid-purged=OFF --databases casademiranda' </dev/null) |
        gzip >"$temporal" || error "mysqldump ha fallado"
    # Una copia que no se puede descomprimir o que no terminó no sirve: se descarta
    gzip --test "$temporal" || error "La copia de la base de datos está dañada"
    zcat "$temporal" | tail -1 | grep -q '^-- Dump completed' || error "La copia de la base de datos está incompleta"
    mv "$temporal" "$archivo"
    registro "Base de datos: $archivo ($(du -h "$archivo" | cut -f1))"
}

copia_ficheros() {
    local archivo="$BACKUP_DIR/ficheros-$MARCA.tgz"
    local temporal="$archivo.parcial"
    tar -czf "$temporal" -C "$INFRA/.." \
        infrastructure/.env \
        server/configuration/password.json \
        infrastructure/facturas-cliente \
        infrastructure/facturas-proveedor \
        infrastructure/check-in || error "No se han podido empaquetar los ficheros"
    tar -tzf "$temporal" >/dev/null || error "La copia de los ficheros está dañada"
    mv "$temporal" "$archivo"
    registro "Ficheros: $archivo ($(du -h "$archivo" | cut -f1), $(tar -tzf "$archivo" | grep -vc '/$') ficheros)"
}

# Conserva la más reciente de cada uno de los últimos DIARIAS días con copia, SEMANALES semanas
# y MENSUALES meses. La fecha sale del nombre del fichero.
rotar() {
    local prefijo=$1 extension=$2
    local copias=()
    mapfile -t copias < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name "$prefijo-*$extension" -printf '%f\n' |
        grep -E "^$prefijo-[0-9]{8}-[0-9]{6}${extension//./\\.}$" | sort -r)
    ((${#copias[@]} > 0)) || return 0

    declare -A conservar=() dias=() semanas=() meses=()
    local copia dia semana mes
    for copia in "${copias[@]}"; do
        dia=${copia#"$prefijo-"}
        dia=${dia:0:8}
        semana=$(date -d "$dia" '+%G-%V')
        mes=${dia:0:6}
        if [[ -z "${dias[$dia]:-}" ]] && ((${#dias[@]} < DIARIAS)); then
            dias[$dia]=1
            conservar[$copia]=1
        fi
        if [[ -z "${semanas[$semana]:-}" ]] && ((${#semanas[@]} < SEMANALES)); then
            semanas[$semana]=1
            conservar[$copia]=1
        fi
        if [[ -z "${meses[$mes]:-}" ]] && ((${#meses[@]} < MENSUALES)); then
            meses[$mes]=1
            conservar[$copia]=1
        fi
    done

    local borradas=0
    for copia in "${copias[@]}"; do
        if [[ -z "${conservar[$copia]:-}" ]]; then
            rm -f "$BACKUP_DIR/$copia"
            borradas=$((borradas + 1))
        fi
    done
    registro "Rotación de $prefijo: se conservan ${#conservar[@]} copias y se borran $borradas"
}

main() {
    mkdir -p "$BACKUP_DIR"
    chmod 700 "$BACKUP_DIR"
    MARCA=$(date '+%Y%m%d-%H%M%S')
    registro "Copia de registroreservas"

    copia_bd
    copia_ficheros
    rotar casademiranda .sql.gz
    rotar ficheros .tgz

    local libre
    libre=$(df -BG --output=avail "$BACKUP_DIR" | tail -1 | tr -dc '0-9')
    if ((libre < MINIMO_GB)); then
        registro "AVISO: quedan $libre GB libres en el disco del servidor (mínimo $MINIMO_GB GB)"
    else
        registro "Disco: $libre GB libres"
    fi
}

main "$@"
