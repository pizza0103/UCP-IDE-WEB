$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
node --test .\tests\*.test.mjs
