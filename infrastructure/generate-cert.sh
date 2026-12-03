#!/bin/bash
# Genera el certificado autofirmado que usa nginx para el acceso por la red local.
#
#   ./generate-cert.sh 192.168.1.171            # IP del servidor (API_HOST de .env)
#   ./generate-cert.sh 192.168.1.171 localhost  # varias IP o nombres
#
# Escribe certs/casademiranda.key y certs/casademiranda.crt. Ninguno de los dos va al
# repositorio: cada máquina genera los suyos. Si ya existen, se guardan con extensión .old.
# Después hay que reiniciar nginx: docker compose restart nginx

set -euo pipefail
# En Git Bash (Windows), evita que -subj "/C=..." se convierta en una ruta de Windows
export MSYS_NO_PATHCONV=1

if [ $# -eq 0 ]; then
    echo "Uso: $0 <ip-o-nombre> [<ip-o-nombre>...]"
    exit 1
fi

# pwd -W da la ruta de Windows en Git Bash; en Linux no existe y se usa pwd
DIR="$(cd "$(dirname "$0")" && { pwd -W 2>/dev/null || pwd; })/certs"
DAYS=825

SAN=""
for host in "$@"; do
    if [[ "$host" =~ ^[0-9.]+$ ]]; then
        SAN="${SAN:+$SAN,}IP:$host"
    else
        SAN="${SAN:+$SAN,}DNS:$host"
    fi
done

mkdir -p "$DIR"
for f in casademiranda.key casademiranda.crt; do
    [ -f "$DIR/$f" ] && mv "$DIR/$f" "$DIR/$f.old"
done

(umask 077 && openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days "$DAYS" \
    -keyout "$DIR/casademiranda.key" -out "$DIR/casademiranda.crt" \
    -subj "/C=ES/O=Casa de Miranda/CN=$1" \
    -addext "subjectAltName=$SAN")
chmod 600 "$DIR/casademiranda.key"
chmod 644 "$DIR/casademiranda.crt"

openssl x509 -in "$DIR/casademiranda.crt" -noout -subject -enddate -ext subjectAltName
echo "Certificado generado en $DIR. Reinicia nginx: docker compose restart nginx"
