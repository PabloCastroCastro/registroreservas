# registroreservas — Contexto para Claude

## Repositorio

https://github.com/PabloCastroCastro/registroreservas

## Descripción
Sistema de gestión de reservas para Casa de Miranda (casa rural). Permite registrar reservas, huéspedes, hacer check-in, generar facturas y cancelar/eliminar reservas.

## Stack

- **Backend**: Node.js + Express, ES Modules (`import/export`), MySQL 8.0
- **Frontend**: Next.js 13 (static export), TypeScript, Tailwind CSS, Flowbite React 0.4.x
- **Infraestructura**: Docker Compose, nginx (reverse proxy + HTTPS), Raspberry Pi OS 64-bit

## Arquitectura

```
nginx (80→443 redirect, SSL termination)
  ├── /           → static files (Next.js build output en /usr/share/nginx/html)
  ├── /reserva    → backend:3003
  ├── /factura    → backend:3003
  ├── /cliente    → backend:3003
  ├── /loginuser  → backend:3003
  └── /upload-booking → backend:3003
```

## Despliegue (Raspberry Pi)

- **IP estática**: `192.168.1.171` (configurada con nmcli, usuario: `pablo`, hostname: `genzo`)
- **Rama de producción**: `main`
- **Arranque**: `infrastructure/launch-docker.sh` (hace `docker compose build frontend` antes que el resto para que nginx pueda copiar los estáticos)
- **Base de datos**: exportar con `infrastructure/db-export.ps1` desde Windows, copiar con `scp` e importar con `infrastructure/db-import.sh`
- **Copias de seguridad**: `infrastructure/backup.sh` (cron diario en la Pi, `~/backups/registroreservas`) y `infrastructure/traer-copias.ps1` (tarea programada en el PC). Ver `infrastructure/README.md`, "Copias de seguridad"
- **Archivo de contraseñas**: `server/configuration/password.json` — NO está en el repo (gitignored). Hay que copiarlo manualmente a la Raspberry Pi con `scp` antes de rebuildar el backend.

## Convenciones importantes

### Tailwind CSS
Solo existen los colores **custom** definidos en `tailwind.config.js`. Los colores de la escala estándar de Tailwind (`bg-yellow-400`, `bg-red-500`, etc.) **no existen** en este proyecto.

| Clase | Color |
|-------|-------|
| `bg-green` | #13ce66 |
| `bg-yellow` | #ffc82c |
| `bg-orange` | #ff7849 |
| `bg-gray-dark` | #273444 |
| `bg-gray` | #8492a6 |
| `bg-gray-light` | #d3dce6 |

### Flowbite React 0.4.x
- **No soporta** `color="warning"`, `color="failure"`, etc. en componentes `<Button>`.
- Usar siempre `className` con los colores custom de Tailwind.

### Números de factura / confirmation_number
Formato: `YYYYMMDD` (fecha checkout) + 3 dígitos secuenciales por fecha.
Generado en `server/invoices/getInvoiceNumber.js` usando la tabla `casademiranda.invoice_sequence`.
Hoy el número de factura es el `confirmation_number` de la reserva (separarlos es la #174).

### Facturas emitidas (GH-197)
- Son registros en `invoices`, `invoice_lines` (cada línea con su tipo de IVA) e `invoice_vat_lines`; lógica en `server/invoices/invoices.js`.
- Se construyen desde la reserva en el servidor (habitaciones, supletorias, noches) más el formulario (destinatario, concepto, extras). La vista previa usa el mismo código.
- **Inmutables**: no se modifican ni se vuelven a emitir (`POST /factura` devuelve 409 con la existente). Se corrigen con rectificativas (fase 2 de #197, pendiente).
- El PDF se genera desde el registro (`pdf/createPDF.js` solo pinta) y nunca se sobrescribe. Listado e informe de gestoría leen de `invoices`, no de la reserva.
- Una reserva facturada no se puede eliminar (409); sí cancelar o editar, con aviso.
- Las facturas anteriores a GH-197 se cargaron desde sus PDF (`server/invoices/migrarFacturasPdf.js`, `source = 'migrada_pdf'`).

### Estado de reservas
- `state = 'ok'` → reserva activa
- `state = 'cancelada'` → reserva cancelada (se puede filtrar en la UI con el checkbox "Ver canceladas")

## Estructura de ramas

- `main` → producción (Raspberry Pi)
- `develop` → integración
- `feature/GH-XX` → features por issue

## Archivos de configuración sensibles (no en repo)

- `server/configuration/password.json` — contraseñas BD, email, secret JWT
- `infrastructure/.env` — contraseña root de MySQL, `CONFIG_MASTER_KEY` y datos del entorno
- `infrastructure/certs/*.key`, `*.crt` — certificado SSL autofirmado de la red local; se genera en cada máquina con `infrastructure/generate-cert.sh` (solo `dhparam.pem` está en el repo)
