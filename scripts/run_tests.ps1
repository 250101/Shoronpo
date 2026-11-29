param(
  [switch]$BackupOnly
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$originalModulePath = $env:PSModulePath

function Invoke-CheckedCommand {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][scriptblock]$Command
  )

  Write-Host "`n== $Name ==" -ForegroundColor Cyan
  & $Command
  if ($LASTEXITCODE -ne 0) {
    throw "$Name fallo con codigo $LASTEXITCODE."
  }
}

try {
  Set-Location -LiteralPath $repo

  if (-not $BackupOnly) {
    Invoke-CheckedCommand 'Pruebas Node y TypeScript' {
      node --experimental-strip-types --test tests/*.test.mjs
    }
  }

  # Algunos entornos de desarrollo anteponen módulos de PowerShell 7 al
  # ejecutar Windows PowerShell 5.1. Eso rompe Microsoft.PowerShell.Security.
  # Las pruebas de backup usan los módulos nativos y restauran el entorno.
  $env:PSModulePath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\Modules'
  Invoke-CheckedCommand 'Pruebas de backup y recuperacion' {
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\backup-scripts.test.ps1
  }

  Write-Host "`nOK: bateria local completa aprobada." -ForegroundColor Green
}
finally {
  $env:PSModulePath = $originalModulePath
  Set-Location -LiteralPath $repo
}
