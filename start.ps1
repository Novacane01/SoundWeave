# Launch SoundWeave · Spotify History Studio (Windows PowerShell)
param(
    [switch]$Production
)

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

function Resolve-PythonCommand {
    if ($env:SOUNDWEAVE_PYTHON -and (Test-Path $env:SOUNDWEAVE_PYTHON)) {
        return @($env:SOUNDWEAVE_PYTHON)
    }
    foreach ($venvPy in @(".venv\Scripts\python.exe", "backend\.venv\Scripts\python.exe")) {
        if (Test-Path $venvPy) {
            return @((Resolve-Path $venvPy).Path)
        }
    }
    $pyCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($pyCmd) {
        return @($pyCmd.Source)
    }
    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        return @($pyLauncher.Source, "-3")
    }
    throw "Python 3.10+ not found on PATH. Install Python or set SOUNDWEAVE_PYTHON."
}

$pyParts = Resolve-PythonCommand
$PythonExe = $pyParts[0]
$PythonPrefixArgs = if ($pyParts.Length -gt 1) { $pyParts[1..($pyParts.Length - 1)] } else { @() }

if ($Production) {
    if (-not (Test-Path "frontend\dist\index.html")) {
        Write-Host "Building frontend bundle..." -ForegroundColor Cyan
        npm --prefix frontend run build
    }
    Write-Host "Starting SoundWeave (single-process) on http://127.0.0.1:8000 ..." -ForegroundColor Green
    & $PythonExe @($PythonPrefixArgs + @("-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", "8000"))
    exit $LASTEXITCODE
}

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
$backendArgs = $PythonPrefixArgs + @("-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", "8000")
$backend = Start-Process -FilePath $PythonExe -ArgumentList $backendArgs -PassThru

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
