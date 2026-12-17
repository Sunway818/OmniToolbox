param(
    [switch]$BrowserPreview,
    [ValidateSet("dev", "public")]
    [string]$Edition = "dev"
)
# OmniToolbox One-Click Development Launcher (Silent Background Engine + Trusted Session Token)
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnginePy = Join-Path $Root "services\engine\.venv\Scripts\python.exe"
$EngineDir = Join-Path $Root "services\engine"
$DesktopDir = Join-Path $Root "apps\desktop"

# Generate a cryptographically random per-launch desktop session token shared only with engine + trusted desktop UI
$tokenBytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($tokenBytes)
$SessionToken = [Convert]::ToBase64String($tokenBytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
$previousToken = $env:OMNI_SESSION_TOKEN
$previousPreview = $env:OMNI_BROWSER_PREVIEW
$previousEdition = $env:OMNI_EDITION
$previousViteEdition = $env:VITE_APP_EDITION
$previousPort = $env:OMNI_PORT
$previousPath = $env:PATH
$EngineProc = $null
$pushedLocation = $false

function Test-LoopbackPortListening {
    param([int]$Port)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne(200, $false)) {
            $client.EndConnect($ar)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

try {
    $requestedPort = if ($env:OMNI_PORT -match '^\d+$') { [int]$env:OMNI_PORT } else { 18765 }
    $enginePort = $requestedPort
    if (Test-LoopbackPortListening -Port $enginePort) {
        Write-Host "[!] Port $enginePort is already occupied by another process (possibly an older engine)." -ForegroundColor Yellow
        $fallbackFound = $false
        for ($candidate = $enginePort + 1; $candidate -le ($enginePort + 20); $candidate++) {
            if (-not (Test-LoopbackPortListening -Port $candidate)) {
                $enginePort = $candidate
                $fallbackFound = $true
                break
            }
        }
        if (-not $fallbackFound) {
            throw "Ports $requestedPort..$($requestedPort + 20) are all busy. Please stop existing engine processes and retry."
        }
        Write-Host "[!] Auto-switched engine port to $enginePort so Vite pairs cleanly with the fresh engine." -ForegroundColor Yellow
    }

    $env:OMNI_PORT = [string]$enginePort
    $env:OMNI_SESSION_TOKEN = $SessionToken
    $env:OMNI_BROWSER_PREVIEW = if ($BrowserPreview) { "1" } else { $null }
    $env:OMNI_EDITION = $Edition
    $env:VITE_APP_EDITION = $Edition
    Write-Host "[1/2] Starting OmniToolbox Python Engine (edition=$Edition, port=$enginePort)..." -ForegroundColor Cyan
    $EngineProc = Start-Process -FilePath $EnginePy -ArgumentList "-m", "app.main" -WorkingDirectory $EngineDir -WindowStyle Hidden -PassThru

    $ready = $false
    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $deadline) {
        if ($EngineProc.HasExited) {
            throw "Engine startup failed (exit code $($EngineProc.ExitCode)). Check port $enginePort before starting the UI."
        }
        if (Test-LoopbackPortListening -Port $enginePort) {
            $ready = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) {
        throw "Engine did not start listening on 127.0.0.1:$enginePort within 20s."
    }

    Write-Host "[2/2] Starting OmniToolbox Desktop App (Tauri 2.0 + Vite, edition=$Edition) ..." -ForegroundColor Green
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
    Push-Location $DesktopDir
    $pushedLocation = $true
    if ($BrowserPreview) {
        Write-Host "To pair a new preview tab, type p and press Enter."
        if ($Edition -eq "public") {
            pnpm run dev:public
        } else {
            pnpm run dev:dev
        }
    } else {
        pnpm tauri dev
    }
}
finally {
    $env:OMNI_SESSION_TOKEN = $previousToken
    $env:OMNI_BROWSER_PREVIEW = $previousPreview
    $env:OMNI_EDITION = $previousEdition
    $env:VITE_APP_EDITION = $previousViteEdition
    $env:OMNI_PORT = $previousPort
    $env:PATH = $previousPath
    if ($pushedLocation) { Pop-Location }
    if ($EngineProc -and -not $EngineProc.HasExited) {
        Write-Host "Stopping Python Engine..." -ForegroundColor Yellow
        Stop-Process -Id $EngineProc.Id -Force -ErrorAction SilentlyContinue
    }
}
