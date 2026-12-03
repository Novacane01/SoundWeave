# Launch SoundWeave · Spotify History Studio (Backend + Frontend)
$ErrorActionPreference = "Stop"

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
