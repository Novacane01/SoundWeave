# Launch SoundWeave · Spotify History Studio (Backend + Frontend)
$ErrorActionPreference = "Stop"

# If running inside a fresh git worktree without a local Personal Store, copy it from the main checkout
if (-not (Test-Path "data\personal.db") -and -not (Test-Path "data\spotify_stats.db")) {
    $gitCommonDir = (git rev-parse --git-common-dir 2>$null)
    if ($gitCommonDir) {
        $mainRoot = Split-Path -Parent (Resolve-Path $gitCommonDir)
        $mainPersonal = Join-Path $mainRoot "data\personal.db"
        $mainLegacy = Join-Path $mainRoot "data\spotify_stats.db"
        if (Test-Path $mainPersonal) {
            Write-Host "Bootstrapping worktree data/ from $mainRoot (personal.db) ..." -ForegroundColor Yellow
            New-Item -ItemType Directory -Force -Path "data" | Out-Null
            Copy-Item -Force $mainPersonal "data\personal.db"
        } elseif (Test-Path $mainLegacy) {
            Write-Host "Bootstrapping worktree data/ from $mainRoot (legacy spotify_stats.db) ..." -ForegroundColor Yellow
            New-Item -ItemType Directory -Force -Path "data" | Out-Null
            Copy-Item -Force $mainLegacy "data\spotify_stats.db"
        }
        $mainOverrides = Join-Path $mainRoot "data\genre_overrides.json"
        if (Test-Path $mainOverrides) {
            New-Item -ItemType Directory -Force -Path "data" | Out-Null
            Copy-Item -Force $mainOverrides "data\genre_overrides.json"
        }
    }
}

$PythonExe = if (Test-Path "C:\Users\kirby\miniconda3\python.exe") {
    "C:\Users\kirby\miniconda3\python.exe"
} else {
    "python"
}

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
$backend = Start-Process -FilePath $PythonExe -ArgumentList "-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", "8000" -PassThru

try {
    Write-Host "Starting Vite frontend on http://localhost:5173 ..." -ForegroundColor Cyan
    Push-Location frontend
    npm run dev
} finally {
    Pop-Location -ErrorAction SilentlyContinue
    if ($backend -and -not $backend.HasExited) {
        Write-Host "Stopping backend..." -ForegroundColor Yellow
        Stop-Process -Id $backend.Id -Force
    }
}
