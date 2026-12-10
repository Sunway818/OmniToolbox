param([switch]$BrowserPreview)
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
$previousPath = $env:PATH
$EngineProc = $null
$pushedLocation = $false
try {
    $env:OMNI_SESSION_TOKEN = $SessionToken
    $env:OMNI_BROWSER_PREVIEW = if ($BrowserPreview) { "1" } else { $null }
    Write-Host "[1/2] Starting OmniToolbox Python Engine..." -ForegroundColor Cyan
    $EngineProc = Start-Process -FilePath $EnginePy -ArgumentList "-m", "app.main" -WorkingDirectory $EngineDir -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 2
    if ($EngineProc.HasExited) { throw "Engine startup failed. Check the port before starting the UI." }
    Write-Host "[2/2] Starting OmniToolbox Desktop App (Tauri 2.0 + Vite) ..." -ForegroundColor Green
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
    Push-Location $DesktopDir
    $pushedLocation = $true
    if ($BrowserPreview) {
        Write-Host "To pair a new preview tab, type p and press Enter."
        pnpm run dev
    } else {
        pnpm tauri dev
    }
}
finally {
    $env:OMNI_SESSION_TOKEN = $previousToken
    $env:OMNI_BROWSER_PREVIEW = $previousPreview
    $env:PATH = $previousPath
    if ($pushedLocation) { Pop-Location }
    if ($EngineProc -and -not $EngineProc.HasExited) {
        Write-Host "Stopping Python Engine..." -ForegroundColor Yellow
        Stop-Process -Id $EngineProc.Id -Force -ErrorAction SilentlyContinue
    }
}
