# Trae al PC las copias de seguridad de producción (infrastructure/README.md, "Copias de seguridad"):
# la copia fuera de la tarjeta SD de la Raspberry Pi.
#
#   .\traer-copias.ps1             trae lo nuevo a %USERPROFILE%\Backups\registroreservas\raspberry
#   .\traer-copias.ps1 -Instalar   además, se copia a %USERPROFILE%\Backups\registroreservas y crea la
#                                  tarea programada que lo ejecuta cada día y al iniciar sesión
#
# Por SSH, con una clave sin frase de paso, copia las copias que aún no tiene. Si el PC lleva días
# apagado, se pone al día al encenderlo. Comprueba además que la copia más reciente del servidor es de
# las últimas 26 horas: si no, la copia diaria de la Raspberry está fallando. En el PC se guardan las
# de los últimos 35 días y la última de cada mes durante dos años. Lo apunta todo en traer-copias.log,
# junto a las copias; los fallos, con «ERROR».

param(
  [string]$Servidor = 'pablo@192.168.1.171',
  [string]$Origen = 'backups/registroreservas',
  [string]$Destino = (Join-Path $env:USERPROFILE 'Backups\registroreservas\raspberry'),
  [int]$HorasMaximas = 26,
  [switch]$Instalar
)

$ErrorActionPreference = 'Stop'
$Tarea = 'Registroreservas - traer copias'
$Patron = '^(casademiranda-\d{8}-\d{6}\.sql\.gz|ficheros-\d{8}-\d{6}\.tgz)$'

# Las copias llevan datos personales y secretos: la carpeta, solo para el usuario
if (-not (Test-Path $Destino)) {
  New-Item -ItemType Directory -Force -Path $Destino | Out-Null
  & icacls $Destino /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" | Out-Null
}
$Registro = Join-Path $Destino 'traer-copias.log'

function Apuntar([string]$Texto) {
  $linea = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Texto
  Add-Content -Path $Registro -Value $linea -Encoding utf8
  Write-Output $linea
}

function Instalar {
  $carpeta = Split-Path $Destino -Parent
  $script = Join-Path $carpeta 'traer-copias.ps1'
  Copy-Item -Path $PSCommandPath -Destination $script -Force
  $shell = (Get-Command pwsh -ErrorAction SilentlyContinue).Source
  if (-not $shell) { $shell = (Get-Command powershell).Source }
  $argumentos = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`" -Servidor $Servidor"
  $accion = New-ScheduledTaskAction -Execute $shell -Argument $argumentos
  $disparadores = @(
    (New-ScheduledTaskTrigger -Daily -At '13:00'),
    (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)
  )
  $ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName $Tarea -Action $accion -Trigger $disparadores -Settings $ajustes `
    -Description 'Trae las copias de seguridad de registroreservas desde la Raspberry Pi' -Force | Out-Null
  Apuntar "Instalado en $script, con la tarea programada «$Tarea»"
}

# Las copias del servidor: "nombre<TAB>bytes<TAB>segundos desde 1970"
function Listar {
  $orden = "cd $Origen && find . -maxdepth 1 -type f \( -name 'casademiranda-*.sql.gz' -o -name 'ficheros-*.tgz' \) -printf '%f\t%s\t%T@\n'"
  $salida = & ssh -o BatchMode=yes -o ConnectTimeout=20 $Servidor $orden 2>&1
  if ($LASTEXITCODE -ne 0) { throw "No se pueden listar las copias en ${Servidor}: $salida" }
  foreach ($linea in $salida) {
    $partes = "$linea".Split("`t")
    if ($partes.Count -eq 3 -and $partes[0] -match $Patron) {
      [pscustomobject]@{
        Nombre = $partes[0]
        Bytes  = [int64]$partes[1]
        Fecha  = [DateTimeOffset]::FromUnixTimeSeconds([int64][double]::Parse($partes[2], [cultureinfo]::InvariantCulture)).LocalDateTime
      }
    }
  }
}

function Traer($Archivo) {
  $local = Join-Path $Destino $Archivo.Nombre
  if ((Test-Path $local) -and (Get-Item $local).Length -eq $Archivo.Bytes) { return $false }
  $temporal = "$local.parcial"
  & scp -q -B -o ConnectTimeout=20 "${Servidor}:$Origen/$($Archivo.Nombre)" $temporal
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $temporal) -or (Get-Item $temporal).Length -ne $Archivo.Bytes) {
    Remove-Item -Force -ErrorAction SilentlyContinue $temporal
    throw "No se ha podido traer $($Archivo.Nombre)"
  }
  Move-Item -Force $temporal $local
  return $true
}

# En el PC: las de los últimos 35 días y la última de cada mes de los dos últimos años
function Rotar([string]$Prefijo) {
  $copias = Get-ChildItem -Path $Destino -File |
    Where-Object { $_.Name -match "^$Prefijo-(\d{8})-\d{6}\." } |
    Sort-Object Name -Descending
  $meses = @{}
  $hoy = (Get-Date).Date
  foreach ($copia in $copias) {
    $fecha = [datetime]::ParseExact($copia.Name.Substring($Prefijo.Length + 1, 8), 'yyyyMMdd', $null)
    $mes = $fecha.ToString('yyyyMM')
    $conservar = ($hoy - $fecha).TotalDays -le 35
    if (-not $meses.ContainsKey($mes) -and $meses.Count -lt 24) {
      $meses[$mes] = $true
      $conservar = $true
    }
    if (-not $conservar) {
      Remove-Item -Force $copia.FullName
      Apuntar "Rotación: borrada $($copia.Name)"
    }
  }
}

try {
  if ($Instalar) { Instalar }
  $remotas = @(Listar)
  $traidas = @($remotas | Where-Object { Traer $_ })
  Rotar 'casademiranda'
  Rotar 'ficheros'
  $bd = @($traidas | Where-Object { $_.Nombre -like 'casademiranda-*' }).Count
  Apuntar "Traídas $bd copias de la base de datos y $($traidas.Count - $bd) de ficheros desde $Servidor"

  $ultima = $remotas | Where-Object { $_.Nombre -like 'casademiranda-*' } | Sort-Object Fecha -Descending | Select-Object -First 1
  if (-not $ultima) { throw "No hay ninguna copia de la base de datos en $Servidor" }
  $horas = [math]::Round(((Get-Date) - $ultima.Fecha).TotalHours, 1)
  if ($horas -gt $HorasMaximas) {
    throw "La copia más reciente de la Raspberry ($($ultima.Nombre)) tiene $horas horas: revisa backup.log en el servidor"
  }
} catch {
  Apuntar "ERROR: $($_.Exception.Message)"
  exit 1
}
