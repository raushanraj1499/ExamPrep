param([int]$Port = 8000)
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$backendDir = Join-Path $projectRoot 'backend'
$venvPython = Join-Path $backendDir '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $venvPython)) { throw 'Run .\setup.ps1 first.' }
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'frontend\dist\index.html'))) { throw 'Frontend build is missing. Run .\setup.ps1 first.' }
Write-Host "ExamPrep: http://127.0.0.1:$Port" -ForegroundColor Cyan
Write-Host 'Keep this terminal open. Press Ctrl+C to stop.'
Push-Location $backendDir
try { & $venvPython -m uvicorn app.main:app --host 127.0.0.1 --port $Port }
finally { Pop-Location }

