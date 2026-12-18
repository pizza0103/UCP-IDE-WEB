param([int]$Port=8765)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 20+ is required. Install Node.js and run this script again.' }
Write-Host "Source: $PSScriptRoot"
Write-Host "Open Chrome/Edge: http://127.0.0.1:$Port/"
node "$PSScriptRoot/server.mjs" $Port
