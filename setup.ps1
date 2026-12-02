param([switch]$DownloadModels)
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$backendDir = Join-Path $projectRoot 'backend'
$frontendDir = Join-Path $projectRoot 'frontend'
$venvPython = Join-Path $backendDir '.venv\Scripts\python.exe'

if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw 'Install Python 3.11 or newer, then rerun setup.' }
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22.12 or newer, then rerun setup.' }

if (-not (Test-Path -LiteralPath $venvPython)) {
    & python -m venv (Join-Path $backendDir '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python environment.' }
}
Write-Host 'Installing Python dependencies...' -ForegroundColor Cyan
# The lock captures this Windows/Python 3.13 setup. Broad requirements support other Python versions.
$pythonVersion = & $venvPython -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'
$requirements = if ($pythonVersion -eq '3.13') { 'requirements-lock.txt' } else { 'requirements.txt' }
& $venvPython -m pip install -r (Join-Path $backendDir $requirements)
if ($LASTEXITCODE -ne 0) { throw 'Python dependency installation failed.' }

if (-not (Test-Path -LiteralPath (Join-Path $backendDir '.env'))) {
    Copy-Item -LiteralPath (Join-Path $backendDir '.env.example') -Destination (Join-Path $backendDir '.env')
}

Push-Location $frontendDir
try {
    Write-Host 'Installing frontend dependencies...' -ForegroundColor Cyan
    & npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
} finally { Pop-Location }

if ($DownloadModels) {
    & $venvPython (Join-Path $backendDir 'download_models.py')
    if ($LASTEXITCODE -ne 0) { throw 'Model download failed. Check your internet connection and retry.' }
}
Write-Host 'Setup complete. Add GROQ_API_KEY to backend/.env, then run .\start.ps1.' -ForegroundColor Green

