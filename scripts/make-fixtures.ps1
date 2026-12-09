# Generates the synthetic test recordings into fixtures\media. Add -Long for the 60-minute one.
param([switch]$Long)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not $env:FFMPEG) {
  $side = Join-Path (Get-Location) "src-tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe"
  if (Test-Path $side) { $env:FFMPEG = $side }
}
$a = @("scripts/make-fixtures.mjs", "--out", "fixtures/media")
if ($Long) { $a += "--long" }
node @a
if ($LASTEXITCODE -ne 0) { throw "make-fixtures failed" }
