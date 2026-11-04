param([string]$Pattern = 'test_flask_supabase.py')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$projectPython = Join-Path $projectRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $projectPython)) {
    throw 'Project virtual environment missing. Create .venv and install web-application/requirements.txt first.'
}
Push-Location $projectRoot
try {
    & $projectPython -c 'from bs4 import BeautifulSoup; assert BeautifulSoup("<p>ready</p>", "html.parser").p.text == "ready"'
    if ($LASTEXITCODE -ne 0) { throw 'Install web-application/requirements.txt into .venv before running backend tests.' }
    & $projectPython -m unittest discover -s tests -p $Pattern
    $testExitCode = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $testExitCode
