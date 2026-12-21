# Start Karaoke Party on Windows with Docker Desktop. Double-click start-windows.cmd
# in the folder above, or run this from PowerShell:
#
#   powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1 -Build
#
# It checks Docker, works out this computer's Wi-Fi address for the TV's QR code,
# downloads the ready-made image (or builds it with -Build), starts the server, waits
# until it answers, then prints the links and opens the TV screen in your browser.
# Safe to run again: it updates to the newest image and keeps the party (room code,
# PIN, guests, queue, scores) on its Docker volume. Works in Windows PowerShell 5.1.
param(
  # Build the image from this folder instead of downloading it.
  [switch]$Build,
  # Don't open the TV screen in the browser at the end.
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)

$Service = 'karaoke-party'
$Image = 'ghcr.io/atrenal/karaoke-party:latest'
$DockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'

function Say([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Magenta }
function Fail([string]$Text) {
  Write-Host ''
  Write-Host "Error: $Text" -ForegroundColor Red
  exit 1
}

# A KEY=value line from .env, read loosely the way Compose does. Empty when unset.
function Get-EnvValue([string]$Key) {
  if (-not (Test-Path .env)) { return '' }
  $value = ''
  foreach ($line in Get-Content .env) {
    if ($line -match "^\s*(export\s+)?$Key\s*=\s*(.*)$") {
      $value = ($Matches[2] -replace '\s+#.*$', '').Trim().Trim('"').Trim("'")
    }
  }
  return $value
}

# Writes .env as UTF-8 without a BOM and with LF line endings, as Compose expects.
function Save-EnvLines([string[]]$Lines) {
  $text = ($Lines -join "`n") + "`n"
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) '.env'), $text, (New-Object System.Text.UTF8Encoding($false)))
}

function Test-Docker {
  docker info *> $null
  return $LASTEXITCODE -eq 0
}

# This computer's address on the Wi-Fi or Ethernet: the adapter with a default
# gateway, skipping virtual ones (WSL, Hyper-V, VPNs). Empty if there's none.
function Get-LanAddress {
  $virtual = 'vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Tailscale|ZeroTier|WireGuard|OpenVPN|TAP|Npcap'
  $configs = Get-NetIPConfiguration -ErrorAction SilentlyContinue |
    Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' -and
      $_.InterfaceAlias -notmatch $virtual -and $_.NetAdapter.InterfaceDescription -notmatch $virtual }
  foreach ($config in $configs) {
    foreach ($address in $config.IPv4Address) {
      if ($address.IPAddress -notmatch '^(127\.|169\.254\.)') { return $address.IPAddress }
    }
  }
  return ''
}

# PUBLIC_URL is the address phones open, shown in the TV's QR code. The container
# can't see the Wi-Fi address, so it's saved in .env. A saved http://<IP>:<port> is
# refreshed when this computer's address changed (laptops often get a new one); any
# other value (your own domain or tunnel address) is left alone.
function Set-PublicUrl([string]$Ip, [string]$Port) {
  if ($env:PUBLIC_URL) { return $env:PUBLIC_URL }
  $saved = Get-EnvValue 'PUBLIC_URL'
  if (-not $Ip) { return $saved }
  $wanted = "http://${Ip}:$Port"
  if ($saved -eq $wanted) { return $saved }
  if ($saved -and $saved -notmatch '^http://\d+\.\d+\.\d+\.\d+(:\d+)?/?$') { return $saved }
  $lines = @()
  if (Test-Path .env) { $lines = @(Get-Content .env | Where-Object { $_ -notmatch '^\s*(export\s+)?PUBLIC_URL\s*=' }) }
  if (-not $saved) {
    $lines += '# The address phones open, shown in the TV QR code. start-windows.cmd keeps it'
    $lines += "# up to date; put your own address here and it's left alone."
  }
  $lines += "PUBLIC_URL=$wanted"
  Save-EnvLines $lines
  if ($saved) { Write-Host "This computer's address changed: PUBLIC_URL is now $wanted (was $saved)." }
  else { Write-Host "Saved PUBLIC_URL=$wanted in .env." }
  return $wanted
}

# --- Docker -----------------------------------------------------------------------

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host ''
  Write-Host 'Docker Desktop is not installed.' -ForegroundColor Red
  Write-Host 'Install it from https://www.docker.com/products/docker-desktop/ , open it once'
  Write-Host 'and wait until it says "Engine running", then run this again.'
  Start-Process 'https://www.docker.com/products/docker-desktop/'
  exit 1
}

if (-not (Test-Docker)) {
  if (Test-Path $DockerDesktop) {
    Say 'Starting Docker Desktop (this can take a minute)...'
    Start-Process $DockerDesktop
    for ($i = 0; $i -lt 60 -and -not (Test-Docker); $i++) { Start-Sleep -Seconds 3 }
  }
  if (-not (Test-Docker)) {
    Fail 'Docker is installed but not running. Open Docker Desktop, wait until it says "Engine running", then run this again.'
  }
}

docker compose version *> $null
if ($LASTEXITCODE -ne 0) { Fail 'Docker Compose is missing. Update Docker Desktop and try again.' }

# --- Settings ---------------------------------------------------------------------

$Port = $env:KARAOKE_PORT
if (-not $Port) { $Port = Get-EnvValue 'KARAOKE_PORT' }
if (-not $Port) { $Port = '3967' }
$env:KARAOKE_PORT = $Port

$Ip = Get-LanAddress
$PublicUrl = Set-PublicUrl $Ip $Port
if ($PublicUrl) { $env:PUBLIC_URL = $PublicUrl }

# --- Image and start --------------------------------------------------------------

$pulled = $false
if (-not $Build) {
  Say 'Downloading the newest version...'
  docker pull $Image
  if ($LASTEXITCODE -eq 0) {
    docker tag $Image 'karaoke-party:latest'
    $pulled = $LASTEXITCODE -eq 0
  }
  if (-not $pulled) { Write-Host "Couldn't download it. Building it on this computer instead." }
}
if (-not $pulled) {
  Say 'Building the party server (the first build takes a few minutes)...'
  if (Get-Command git -ErrorAction SilentlyContinue) {
    $commit = git rev-parse HEAD 2> $null
    if ($LASTEXITCODE -eq 0 -and $commit) { $env:GIT_COMMIT = $commit }
  }
  docker compose build
  if ($LASTEXITCODE -ne 0) { Fail 'The build failed. Its output is above.' }
}

Say "Starting the party server on port $Port..."
docker compose up -d --no-build --remove-orphans
if ($LASTEXITCODE -ne 0) { Fail "Docker couldn't start the server. If the port is taken, set KARAOKE_PORT=8080 in .env and try again." }

Say 'Waiting for the server to answer...'
$healthy = $false
for ($i = 0; $i -lt 90 -and -not $healthy; $i++) {
  try {
    $reply = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://localhost:$Port/healthz"
    $healthy = $reply.StatusCode -eq 200
  } catch { Start-Sleep -Seconds 2 }
}
if (-not $healthy) {
  docker compose logs --tail 40 $Service
  Fail "The server didn't come up in 3 minutes. The log is above."
}

# --- Links ------------------------------------------------------------------------

$code = ''
$log = docker compose logs $Service 2> $null | Out-String
$found = [regex]::Matches($log, 'room code ([A-Z]{4})')
if ($found.Count -gt 0) { $code = $found[$found.Count - 1].Groups[1].Value }

$base = $PublicUrl
if (-not $base) { $base = "http://localhost:$Port" }
$query = ''
if ($code) { $query = "?room=$code" }
$tvUrl = "$base/tv$query"

Say 'Ready!'
Write-Host "  TV:     $tvUrl   (open it on the TV, full screen with F11)"
Write-Host "  Phones: $base/$query   (or scan the QR code on the TV)"
Write-Host "  Host:   $base/admin$query"
if ($code) { Write-Host "  Room:   $code" }
Write-Host ''
Write-Host '  Phones must be on the same Wi-Fi as this computer.'
Write-Host '  Before guests arrive, press H on the TV screen and choose a host PIN.'

$profiles = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' }
if ($profiles) {
  Write-Host ''
  Write-Host '  Windows treats this network as Public, which can stop phones from connecting.' -ForegroundColor Yellow
  Write-Host '  Switch it to Private: Settings > Network & internet > Wi-Fi (or Ethernet) > Private network.' -ForegroundColor Yellow
}
if (-not $Ip) {
  Write-Host ''
  Write-Host "  Couldn't find this computer's Wi-Fi address, so the TV's QR code may not work." -ForegroundColor Yellow
  Write-Host "  Run ipconfig, then put PUBLIC_URL=http://<IPv4 Address>:$Port in .env and run this again." -ForegroundColor Yellow
}

if (-not $NoBrowser) { Start-Process $tvUrl }
