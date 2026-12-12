<#
.SYNOPSIS
  Start, check or stop the local Docling PDF processor and its Cloudflare tunnel.

.DESCRIPTION
  start   Starts the "docling" Docker container (creating it on first use), waits until
          it is healthy, opens a Cloudflare quick tunnel, checks the tunnel, prints the
          public https:// URL and copies it to the clipboard. Paste that URL into the
          admin dashboard: PDF extraction > Docling server URL.
  status  Shows the container state, the tunnel URL and whether both answer.
  stop    Closes the tunnel and stops the container. The app then uses pypdf.

  See docs/DOCLING_LOCAL_SETUP.md for the full guide.

.EXAMPLE
  .\scripts\docling.ps1 start
  .\scripts\docling.ps1 status
  .\scripts\docling.ps1 stop
#>
param(
  [ValidateSet("start", "status", "stop")]
  [string]$Action = "start",
  [string]$Image = "vikumz2k/pdf-processor:latest",
  [int]$Port = 8080,
  [string]$ContainerName = "docling"
)

$ErrorActionPreference = "Stop"
# Windows PowerShell 5.1 may default to old TLS versions, which Cloudflare rejects.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$stateFile = Join-Path $env:TEMP "docling-tunnel.json"
$logFile = Join-Path $env:TEMP "docling-tunnel.log"
$localUrl = "http://localhost:$Port"

function Get-Health([string]$url) {
  try { return Invoke-RestMethod -Uri "$url/" -TimeoutSec 15 }
  catch {
    # Set $env:DOCLING_DEBUG = "1" to see why a check failed.
    if ($env:DOCLING_DEBUG) { Write-Host "  check $url failed: $($_.Exception.Message)" -ForegroundColor DarkYellow }
    return $null
  }
}

function Get-ContainerState {
  $state = docker ps -a --filter "name=^$ContainerName$" --format "{{.State}}" 2>$null
  if ($LASTEXITCODE -ne 0) { throw "Docker isn't running. Start Docker Desktop and try again." }
  return $state
}

# The saved tunnel is trusted only if the process with that ID is still the same cloudflared
# (same start time and executable). After a reboot Windows can reuse the ID for another program.
function Get-Tunnel {
  if (-not (Test-Path $stateFile)) { return $null }
  $saved = Get-Content $stateFile -Raw | ConvertFrom-Json
  $process = Get-Process -Id $saved.pid -ErrorAction SilentlyContinue
  if ($process -and $process.StartTime.ToString("o") -eq $saved.started -and $process.Path -eq $saved.path) { return $saved }
  Remove-Item $stateFile -ErrorAction SilentlyContinue
  return $null
}

function Find-Cloudflared {
  $command = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  foreach ($path in @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe")) {
    if (Test-Path $path) { return $path }
  }
  throw "cloudflared isn't installed. Run: winget install --id Cloudflare.cloudflared"
}

function Read-Secret([string]$name, [string]$hint) {
  $fromEnv = [Environment]::GetEnvironmentVariable($name)
  if ($fromEnv) { return $fromEnv }
  $secure = Read-Host -AsSecureString "$name ($hint)"
  return [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}

switch ($Action) {
  "start" {
    # 0. Refuse early if a tunnel is already open for a different local server.
    $existingTunnel = Get-Tunnel
    if ($existingTunnel -and $existingTunnel.target -ne $localUrl) {
      throw "A tunnel is already open for $($existingTunnel.target). Run '.\scripts\docling.ps1 stop' first."
    }

    # 1. Container
    $state = Get-ContainerState
    if (-not $state) {
      Write-Host "Creating the '$ContainerName' container from $Image (first run)..."
      $token = Read-Secret "PDF_PROCESSOR_TOKEN" "the same token the app uses"
      $gemini = Read-Secret "GEMINI_API_KEY" "your Gemini API key"
      if ($token.Length -lt 32) { throw "PDF_PROCESSOR_TOKEN must be at least 32 characters." }
      docker run -d --name $ContainerName --restart unless-stopped -p "${Port}:8080" `
        -e "PDF_PROCESSOR_TOKEN=$token" -e "GEMINI_API_KEY=$gemini" $Image | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Couldn't create the container. Is the image downloaded (docker pull $Image)?" }
    } elseif ($state -ne "running") {
      Write-Host "Starting the '$ContainerName' container..."
      docker start $ContainerName | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Couldn't start the '$ContainerName' container. Check: docker logs $ContainerName" }
    } else {
      Write-Host "The '$ContainerName' container is already running."
    }

    # 2. Wait until Docling answers (loading the models takes up to a minute or two)
    Write-Host "Waiting for Docling at $localUrl ..."
    $health = $null
    for ($i = 0; $i -lt 90 -and -not $health; $i++) { $health = Get-Health $localUrl; if (-not $health) { Start-Sleep -Seconds 2 } }
    if (-not $health) { throw "Docling didn't respond within 3 minutes. Check: docker logs $ContainerName" }
    if ($health.extractor -ne "docling") { throw "The server on port $Port reports extractor '$($health.extractor)', not 'docling'. Is this the right image?" }
    Write-Host "Docling is running locally."

    # 3. Tunnel: reuse a running one (step 0 made sure it points at this local server).
    $tunnel = Get-Tunnel
    if (-not $tunnel) {
      Write-Host "Opening a Cloudflare quick tunnel..."
      $cloudflared = Find-Cloudflared
      Remove-Item $logFile -ErrorAction SilentlyContinue
      # Redirect both streams so the background tunnel doesn't hold this console's output open.
      $process = Start-Process -FilePath $cloudflared -ArgumentList @("tunnel", "--url", $localUrl) `
        -RedirectStandardError $logFile -RedirectStandardOutput "$logFile.out" -WindowStyle Hidden -PassThru
      $url = $null
      for ($i = 0; $i -lt 60 -and -not $url; $i++) {
        Start-Sleep -Seconds 1
        if (Test-Path $logFile) {
          $match = Select-String -Path $logFile -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" | Select-Object -First 1
          if ($match) { $url = $match.Matches[0].Value }
        }
      }
      if (-not $url) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue; throw "The tunnel didn't start. See $logFile" }
      $started = (Get-Process -Id $process.Id).StartTime.ToString("o")
      $tunnel = [pscustomobject]@{ pid = $process.Id; started = $started; path = $cloudflared; target = $localUrl; url = $url }
      $tunnel | ConvertTo-Json | Set-Content -Path $stateFile -Encoding utf8
    } else {
      Write-Host "Reusing the tunnel that is already open."
    }

    # 4. Check the tunnel end to end. cloudflared prints the URL before Cloudflare has registered
    #    the name, and asking too early makes Windows cache a "not found" answer for minutes.
    #    So wait until cloudflared logs a registered connection, then a little longer.
    for ($i = 0; $i -lt 60; $i++) {
      if ((Test-Path $logFile) -and (Select-String -Path $logFile -Pattern "Registered tunnel connection" -Quiet)) { break }
      Start-Sleep -Seconds 1
    }
    Start-Sleep -Seconds 5
    $remote = $null
    for ($i = 0; $i -lt 10 -and -not $remote; $i++) {
      $remote = Get-Health $tunnel.url
      if (-not $remote) {
        # Drop any cached "not found" answer before retrying.
        try { Clear-DnsClientCache } catch { }
        Start-Sleep -Seconds 4
      }
    }
    try { Set-Clipboard -Value $tunnel.url; $copied = " (copied to the clipboard)" } catch { $copied = "" }
    Write-Host ""
    if ($remote) {
      Write-Host "Docling is online at: $($tunnel.url)$copied" -ForegroundColor Green
      Write-Host "Next: admin dashboard > PDF extraction > paste it into 'Docling server URL', choose Docling, Save."
    } else {
      Write-Warning "Docling runs locally, but the tunnel $($tunnel.url) isn't reachable yet$copied."
      Write-Host "Check again in a minute with '.\scripts\docling.ps1 status' before using it in the admin dashboard."
    }
    Write-Host "Stop with: .\scripts\docling.ps1 stop"
  }

  "status" {
    $state = Get-ContainerState
    Write-Host ("Container '{0}': {1}" -f $ContainerName, $(if ($state) { $state } else { "not created" }))
    $health = Get-Health $localUrl
    Write-Host ("Local server {0}: {1}" -f $localUrl, $(if ($health) { "online, extractor=$($health.extractor)" } else { "not answering" }))
    $tunnel = Get-Tunnel
    if ($tunnel) {
      $remote = Get-Health $tunnel.url
      Write-Host ("Tunnel {0}: {1}" -f $tunnel.url, $(if ($remote) { "online" } else { "not answering" }))
    } else {
      Write-Host "Tunnel: not running"
    }
  }

  "stop" {
    $tunnel = Get-Tunnel
    if ($tunnel) {
      Stop-Process -Id $tunnel.pid -Force -ErrorAction SilentlyContinue
      Remove-Item $stateFile -ErrorAction SilentlyContinue
      Write-Host "Tunnel closed."
    } else {
      Write-Host "No tunnel was running."
    }
    if ((Get-ContainerState) -eq "running") {
      docker stop $ContainerName | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Couldn't stop the '$ContainerName' container. Try: docker stop $ContainerName" }
      Write-Host "Container '$ContainerName' stopped. New PDFs will use pypdf until you start Docling again."
    }
  }
}
