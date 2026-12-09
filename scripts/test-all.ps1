# Runs every Firefight test on Windows and prints a plain-English summary.
#   powershell -ExecutionPolicy Bypass -File scripts\test-all.ps1          everything
#   powershell -ExecutionPolicy Bypass -File scripts\test-all.ps1 -Quick   skips the Rust pipeline test and the UI tests
# Needs: Node 22, Rust (stable, MSVC), and the FFmpeg sidecars (scripts\fetch-ffmpeg.ps1 fetches them).
# The test recordings are SHA-256 hashed before and after the whole run: if any byte changed, the run fails.
param([switch]$Quick)
$ErrorActionPreference = "Continue"
Set-Location (Join-Path $PSScriptRoot "..")
$pass = @(); $fail = @()
function Step($name, [scriptblock]$cmd) {
  Write-Host ""; Write-Host "== $name"
  $t = [Diagnostics.Stopwatch]::StartNew()
  & $cmd
  if ($LASTEXITCODE -eq 0) { $script:pass += "$name ($([int]$t.Elapsed.TotalSeconds) s)" } else { $script:fail += $name }
}
$side = "src-tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe"
if (-not (Test-Path $side)) { & powershell -ExecutionPolicy Bypass -File scripts\fetch-ffmpeg.ps1 }
$env:FFMPEG = (Resolve-Path $side).Path
$env:FFPROBE = (Resolve-Path "src-tauri\binaries\ffprobe-x86_64-pc-windows-msvc.exe").Path
if (-not (Test-Path "src-tauri\binaries\whisper-cpu-x86_64-pc-windows-msvc.exe")) { & powershell -ExecutionPolicy Bypass -File scripts\build-whisper.ps1 -AllowNoVulkan }
if (-not (Test-Path "src-tauri\resources\models\ggml-small.en-q5_1.bin")) { & powershell -ExecutionPolicy Bypass -File scripts\fetch-models.ps1 }
if (-not (Test-Path "fixtures\media\ff-h264-4trk.mp4")) { & powershell -ExecutionPolicy Bypass -File scripts\make-fixtures.ps1 }
if (-not (Test-Path "fixtures\media\ff-callout.mp4")) { node scripts/make-speech-fixture.mjs --out fixtures/media }
function HashMedia { Get-ChildItem fixtures\media -File | Where-Object { $_.Extension -in ".mp4", ".mkv" } | Sort-Object Name | ForEach-Object { "$($_.Name) $((Get-FileHash $_.FullName -Algorithm SHA256).Hash)" } }
$before = HashMedia

Step "Types (tsc)" { npm run --silent typecheck }
Step "Lint (eslint)" { npm run --silent lint }
Step "Unit + property tests (vitest)" { npx vitest run }
if ($Quick) {
  Step "Rust tests (no pipeline)" { cargo test --manifest-path src-tauri/Cargo.toml --lib --test safety }
} else {
  Step "Rust tests (incl. real FFmpeg pipeline + safety audit)" { cargo test --manifest-path src-tauri/Cargo.toml }
  Step "Real pipeline on the fixtures" { powershell -ExecutionPolicy Bypass -File scripts\pipeline-truth.ps1 }
  Step "Callout: real transcription vs ground truth (WER, word times, fight)" { node scripts/callout-truth.mjs }
  Step "Ground truth, Auto rough cut, XML round trip" { npm run --silent test:truth }
  Step "Mock build for UI tests" { npm run --silent build:mock }
  if (Test-Path "fixtures\mock-public\mock-media\index.json") {
    Step "UI tests (Playwright, Chromium)" { npx playwright test --reporter=line }
  } else {
    Write-Host "UI tests skipped: mock media is built on Linux/CI (bash scripts/make-mock-media.sh)."
  }
  Step "Browser edition build" { npm run --silent build:web }
  npx playwright install chromium | Out-Host  # once per PC; does nothing when it is already there
  Step "Browser edition on the fixture recordings (Playwright, real decoding)" { npx playwright test -c playwright.web.config.ts --reporter=line }
}

$after = HashMedia
if (($before -join "`n") -eq ($after -join "`n")) { $pass += "Test recordings byte-identical (SHA-256, $($before.Count) files)" } else { $fail += "Test recordings CHANGED" }

Write-Host ""; Write-Host "======== Summary"
$pass | ForEach-Object { Write-Host "  OK   $_" -ForegroundColor Green }
$fail | ForEach-Object { Write-Host "  FAIL $_" -ForegroundColor Red }
Write-Host "  $($pass.Count) passed, $($fail.Count) failed"
if ($fail.Count -gt 0) { exit 1 }
