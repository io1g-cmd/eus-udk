$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# Double-click: keep window open on failure / when already up.
$interactive = $Host.Name -eq "ConsoleHost"
function Hold([string]$msg) {
  if ($msg) { Write-Host $msg }
  if ($interactive -and -not $env:EUSS_NO_PAUSE) {
    Write-Host ""
    Read-Host "Press Enter to close"
  }
}

try {
  if (-not (Test-Path node_modules)) { npm install }

  $env:EUSS_PORT = if ($env:EUSS_PORT) { $env:EUSS_PORT } else { "3793" }
  $health = "http://127.0.0.1:{0}/health" -f $env:EUSS_PORT
  $tokenFile = Join-Path $PSScriptRoot ".tunnel-token"
  $cfLocal = Join-Path $PSScriptRoot "cloudflared.exe"

  function Get-Cloudflared {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $cands = @(
      $cfLocal,
      "$env:LOCALAPPDATA\cloudflared\cloudflared.exe",
      "C:\Program Files\cloudflared\cloudflared.exe"
    )
    foreach ($p in $cands) { if ($p -and (Test-Path $p)) { return $p } }
    return $null
  }

  function Install-Cloudflared {
    Write-Host "downloading cloudflared.exe ..."
    $url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    Invoke-WebRequest -Uri $url -OutFile $cfLocal -UseBasicParsing
    if (-not (Test-Path $cfLocal)) { throw "cloudflared download failed" }
    return $cfLocal
  }

  function Test-Euss {
    try {
      $h = Invoke-RestMethod -Uri $health -TimeoutSec 2
      return ($h.ok -and $h.service -eq "euss")
    } catch { return $false }
  }

  function Start-Tunnel {
    if (-not (Test-Path $tokenFile)) {
      Write-Host "WARN: no .tunnel-token - wss://euss.myeus.com will stay 530"
      return
    }
    $busy = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      $_.Name -match "cloudflared" -or ([string]$_.CommandLine -match "cloudflared")
    }
    if ($busy) {
      Write-Host ("cloudflared already pid={0}" -f $busy[0].ProcessId)
      return
    }
    $cf = Get-Cloudflared
    if (-not $cf) { $cf = Install-Cloudflared }
    $env:TUNNEL_TOKEN = (Get-Content $tokenFile -Raw).Trim()
    if (-not $env:TUNNEL_TOKEN) { throw ".tunnel-token empty" }
    Start-Process -FilePath $cf -ArgumentList @("tunnel", "--no-autoupdate", "run") -WorkingDirectory $PSScriptRoot -WindowStyle Minimized
    Write-Host ("cloudflared -> wss://euss.myeus.com -> 127.0.0.1:{0}" -f $env:EUSS_PORT)
  }

  $up = Test-Euss
  if ($up) {
    Write-Host ("euss already running :{0}" -f $env:EUSS_PORT)
    try {
      $h = Invoke-RestMethod -Uri $health -TimeoutSec 2
      Write-Host ("health bridge={0} bps={1} sessions={2}" -f $h.bridge, $h.bps, $h.sessions)
    } catch {}
  } else {
    Write-Host ("starting euss :{0}" -f $env:EUSS_PORT)
  }

  Start-Tunnel

  if ($up) {
    Hold "euss already up - tunnel checked. (set EUSS_NO_PAUSE=1 to skip pause)"
    exit 0
  }

  $ErrorActionPreference = "Continue"
  node server.js
  Hold ("euss exited code={0}" -f $LASTEXITCODE)
}
catch {
  Write-Host ("ERROR: " + $_.Exception.Message) -ForegroundColor Red
  Hold ""
  exit 1
}
