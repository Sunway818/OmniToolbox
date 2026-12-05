# OmniToolbox One-Click Development Launcher (Silent Background Engine)
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnginePy = Join-Path $Root "services\engine\.venv\Scripts\python.exe"
$EngineDir = Join-Path $Root "services\engine"
$DesktopDir = Join-Path $Root "apps\desktop"

Write-Host "[1/2] Starting OmniToolbox Python Engine silently on http://127.0.0.1:18765 ..." -ForegroundColor Cyan
$EngineProc = Start-Process -FilePath $EnginePy -ArgumentList "-m", "app.main" -WorkingDirectory $EngineDir -WindowStyle Hidden -PassThru

try {
    Start-Sleep -Seconds 2
    Write-Host "[2/2] Starting OmniToolbox Desktop App (Tauri 2.0 + Vite) ..." -ForegroundColor Green
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
    Push-Location $DesktopDir
    pnpm tauri dev
}
finally {
    Pop-Location -ErrorAction SilentlyContinue
    if ($EngineProc -and -not $EngineProc.HasExited) {
        Write-Host "Stopping Python Engine..." -ForegroundColor Yellow
        Stop-Process -Id $EngineProc.Id -Force -ErrorAction SilentlyContinue
    }
}
