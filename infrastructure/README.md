# Instalación en Raspberry Pi

## Requisitos

- Raspberry Pi 4 o superior
- Raspberry Pi OS **64 bits** (necesario para MySQL)
- Conexión a la red local por cable ethernet
- Acceso SSH habilitado

---

## 1. Preparar la Raspberry Pi

### 1.1 Habilitar SSH

En la Raspberry Pi con monitor conectado, o desde Raspberry Pi Imager al grabar la tarjeta SD (opción recomendada):

```bash
sudo systemctl enable ssh
sudo systemctl start ssh
```

### 1.2 Obtener la IP temporal

```bash
hostname -I
```

Desde este momento puedes trabajar en remoto desde tu ordenador.

---

## 2. Conectarse por SSH

Desde Windows (PowerShell o CMD):

```powershell
ssh pi@<ip-temporal>
```

El usuario por defecto es `pi`. Sustituye `<ip-temporal>` por la IP obtenida en el paso anterior.

---

## 3. Configurar IP estática

Para que el sistema siempre sea accesible en `192.168.1.171`:

```bash
sudo nano /etc/dhcpcd.conf
```

Añadir al final del archivo:

```
interface eth0
static ip_address=192.168.1.171/24
static routers=192.168.1.1
static domain_name_servers=8.8.8.8
```

Guardar (`Ctrl+O`, `Enter`, `Ctrl+X`) y reiniciar:

```bash
sudo reboot
```

Reconectarse con la IP fija:

```powershell
ssh pi@192.168.1.171
```

---

## 4. Instalar Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Cerrar la sesión SSH y volver a conectarse para que aplique el grupo:

```powershell
exit
ssh pi@192.168.1.171
```

Verificar que Docker funciona:

```bash
docker run hello-world
```

---

## 5. Clonar el repositorio

```bash
git clone https://github.com/PabloCastroCastro/registroreservas.git
cd registroreservas/infrastructure
chmod +x launch-docker.sh db-import.sh generate-cert.sh backup.sh
```

Generar el certificado autofirmado para el acceso por la red local, con la IP del servidor (la misma que `API_HOST` en `.env`):

```bash
./generate-cert.sh 192.168.1.171
```

La clave y el certificado no están en el repositorio: cada máquina genera los suyos. Caducan a los 825 días; para renovarlos, volver a ejecutar el script y `docker compose restart nginx`. El navegador avisará la primera vez porque es autofirmado. El acceso por Tailscale usa otro certificado (`tailscale-cert-renew.sh`).

---

## 6. Migrar la base de datos

### 6.1 Exportar desde Windows

En tu ordenador Windows, con los contenedores Docker corriendo:

```powershell
cd infrastructure
.\db-export.ps1
```

Esto genera el archivo `bbdd/casademiranda-dump.sql`.

### 6.2 Copiar a la Raspberry Pi

```powershell
scp bbdd\casademiranda-dump.sql pi@192.168.1.171:~/registroreservas/infrastructure/bbdd/
```

---

## 7. Arrancar los servicios

En la Raspberry Pi:

```bash
cd ~/registroreservas/infrastructure
./launch-docker.sh
```

Esperar ~30 segundos a que MySQL esté listo y luego importar la base de datos:

```bash
./db-import.sh bbdd/casademiranda-dump.sql
```

Verificar que todos los contenedores están corriendo:

```bash
docker ps
```

Deben aparecer: `db`, `backend`, `frontend`, `nginx`.

La aplicación estará disponible en: **https://192.168.1.171**

> El navegador mostrará una advertencia por el certificado autofirmado la primera vez. Acepta la excepción de seguridad para continuar.

---

## 8. Configurar arranque automático

Para que los servicios se inicien automáticamente al encender la Raspberry Pi:

```bash
sudo cp ~/registroreservas/infrastructure/registroreservas.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable registroreservas
sudo systemctl start registroreservas
```

---

## Gestión del servicio

| Acción | Comando |
|--------|---------|
| Ver estado | `sudo systemctl status registroreservas` |
| Parar | `sudo systemctl stop registroreservas` |
| Reiniciar | `sudo systemctl restart registroreservas` |
| Ver logs | `journalctl -u registroreservas -f` |
| Logs de contenedores | `docker compose logs -f` |

---

## Actualizar la aplicación

```bash
cd ~/registroreservas/infrastructure
~/registroreservas/infrastructure/backup.sh   # copia antes de tocar nada
git pull
docker compose up -d --build
docker compose restart nginx   # nginx guarda las IP de los contenedores: tras recrearlos da 502 hasta reiniciarlo
```

Comprobar después que `https://<servidor>/` responde y que `/reserva` sin sesión devuelve 401.

---

## Copias de seguridad

| Qué | Dónde | Cuándo | Script |
|-----|-------|--------|--------|
| Base de datos (`casademiranda-*.sql.gz`) y ficheros que no están en git (`ficheros-*.tgz`: `.env`, `password.json`, facturas y check-in) | `~/backups/registroreservas` en la Raspberry Pi | cada día a las 02:00 | `backup.sh` |
| Copia fuera de la tarjeta SD | `%USERPROFILE%\Backups\registroreservas\raspberry` en el PC | cada día a las 13:00 o al iniciar sesión | `traer-copias.ps1` |

En la Raspberry se conserva la última copia de cada uno de los últimos 7 días, 4 semanas y 6 meses; en el PC, las de los últimos 35 días y la última de cada mes durante dos años.

Las copias llevan datos personales, y `.env` y `password.json` juntos dan acceso a todos los secretos: las carpetas solo son accesibles para el usuario. No subirlas a ningún sitio sin cifrar.

### En la Raspberry

```bash
crontab -e
```

y añadir:

```
0 2 * * * /home/pablo/registroreservas/infrastructure/backup.sh >> /home/pablo/backups/registroreservas/backup.log 2>&1 # registroreservas-backup
```

Para probarlo a mano: `~/registroreservas/infrastructure/backup.sh`. Los fallos quedan en `backup.log` con `ERROR`; los avisos de poco disco, con `AVISO`.

### En el PC

Necesita entrar por SSH sin contraseña (clave sin frase de paso en `~/.ssh`; comprobar con `ssh -o BatchMode=yes pablo@192.168.1.171 true`). Desde `infrastructure`, en PowerShell y con tu usuario:

```powershell
.\traer-copias.ps1 -Instalar
```

Se copia a `%USERPROFILE%\Backups\registroreservas` y crea la tarea programada «Registroreservas - traer copias». Si cambia el script en el repositorio, volver a ejecutarlo con `-Instalar`. Para ver cómo fue:

```powershell
Get-ScheduledTaskInfo 'Registroreservas - traer copias' | Select-Object LastRunTime, LastTaskResult
Get-Content "$env:USERPROFILE\Backups\registroreservas\raspberry\traer-copias.log" -Tail 5
```

`LastTaskResult` distinto de 0 o una línea con `ERROR` indican un fallo: la Raspberry no responde, o su copia más reciente tiene más de 26 horas (la copia diaria del servidor está fallando).

### Restaurar

```bash
cd ~/registroreservas/infrastructure
./backup.sh                                       # copia del estado actual, por si acaso

# Base de datos: sustituye las tablas de casademiranda por las de la copia
zcat ~/backups/registroreservas/casademiranda-AAAAMMDD-HHMMSS.sql.gz |
  docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'

# Ficheros: .env, password.json, facturas y check-in
tar -xzf ~/backups/registroreservas/ficheros-AAAAMMDD-HHMMSS.tgz -C ~/registroreservas
docker compose up -d --build backend && docker compose restart nginx
```

Desde el PC, copiar antes la copia a la Raspberry con `scp`. Conviene probar de vez en cuando que una copia se restaura, en un MySQL aparte: `docker run -d --name prueba -e MYSQL_ROOT_PASSWORD=prueba mysql:8.0.33`, importar con `docker exec -i prueba mysql -uroot -pprueba` y borrarlo al acabar.

---

## Contraseñas y secretos

Hay dos ficheros, ninguno en el repositorio. Cada entorno tiene los suyos.

| Fichero | Contenido | Quién lo usa |
|---------|-----------|--------------|
| `infrastructure/.env` | `MYSQL_ROOT_PASSWORD`, `CONFIG_MASTER_KEY` y datos del entorno (plantilla: `.env.example`) | Docker Compose |
| `server/configuration/password.json` | Secretos del backend, cifrados con `CONFIG_MASTER_KEY` | Backend; se copia dentro de la imagen al construirla |

Claves de `password.json`:

| Clave | Uso |
|-------|-----|
| `sql.password` | Conexión a MySQL. Debe ser la misma que `MYSQL_ROOT_PASSWORD` |
| `server.secretKey` | Firma de los tokens de sesión (JWT). Al cambiarla se cierran las sesiones |
| `mail.reservas.password` | Correo de confirmaciones de reserva |
| `mail.facturacion.password` | Correo de facturas y de check-in |
| `mail.gmail.imap.user`, `mail.gmail.imap.password` | Lectura del buzón de Gmail |
| `codigoEstablecimiento` | Código del establecimiento en el XML de check-in |

`encryptSecrets.js` cifra las claves cuyo nombre contiene `password` o `secretKey`; el resto queda en claro. Las contraseñas de los usuarios de la aplicación no están aquí: se guardan en la tabla `users` con bcrypt.

### Configurar un entorno nuevo

1. Copiar `.env.example` a `.env` y rellenarlo.
2. Crear `server/configuration/password.json` con las claves de la tabla en claro.
3. Cifrarlo:

   ```bash
   docker compose run --rm --no-deps \
     -v "$(pwd)/../server/configuration:/server/configuration" \
     backend node configuration/encryptSecrets.js
   rm -f ../server/configuration/*.bak
   ```

4. Limitar los permisos: `chmod 600 .env ../server/configuration/password.json`.
5. Levantar con `./launch-docker.sh`. Tras cualquier cambio en `password.json` hay que reconstruir el backend: `docker compose up -d --build backend`.

Al copiar `password.json` a otra máquina hay que llevar la misma `CONFIG_MASTER_KEY`.

---

## Rotar la contraseña de la base de datos

Cambiar `MYSQL_ROOT_PASSWORD` en `compose.yaml`/`.env` **no rota la contraseña real** de un MySQL que ya tiene datos: esa variable solo la usa la imagen oficial de MySQL para fijarla la primera vez que se inicializa el volumen (`bbdd/data`). En un despliegue ya en marcha hay que rotarla a mano contra el MySQL en vivo:

```bash
cd ~/registroreservas/infrastructure

# 1. Backup antes de tocar nada
docker compose exec db sh -c 'mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" casademiranda' > "bbdd/casademiranda-backup-$(date +%Y%m%d-%H%M).sql"

# 2. Generar contraseña nueva y rotarla en el MySQL en vivo
NEW_PASS=$(openssl rand -hex 24)
# (la contraseña actual se lee dentro del contenedor: en el host la variable no existe)
docker compose exec -T db sh -c 'mysql -u root -p"$MYSQL_ROOT_PASSWORD"' <<SQL
ALTER USER 'root'@'%' IDENTIFIED BY '${NEW_PASS}';
ALTER USER 'root'@'localhost' IDENTIFIED BY '${NEW_PASS}';
FLUSH PRIVILEGES;
SQL

# Verificar que la nueva contraseña funciona antes de seguir
docker compose exec db mysql -u root -p"${NEW_PASS}" -e "SELECT 1;"

# 3. Guardar la nueva contraseña en .env
sed -i "s/^MYSQL_ROOT_PASSWORD=.*/MYSQL_ROOT_PASSWORD=${NEW_PASS}/" .env

# 4. Actualizar la contraseña en la configuración del backend y volver a cifrarla
docker compose run --rm \
  -v "$(pwd)/../server/configuration:/server/configuration" \
  backend node configuration/setSecret.js sql.password "${NEW_PASS}"
docker compose run --rm \
  -v "$(pwd)/../server/configuration:/server/configuration" \
  backend node configuration/encryptSecrets.js

# 5. Reiniciar el backend con la contraseña nueva
docker compose up -d --build backend
rm -f ../server/configuration/*.bak
```

> Las contraseñas de configuración del backend se guardan cifradas (AES-256-GCM, clave maestra `CONFIG_MASTER_KEY` en `.env`). El paso 4 actualiza el valor y lo vuelve a cifrar automáticamente; no deja copias en claro en disco.

Verificar que el backend arrancó bien antes de dar la rotación por terminada:

```bash
docker compose logs --tail=30 backend
curl -sk https://localhost/reserva -o /dev/null -w "%{http_code}\n"
```
