# Windows twin of pipeline-truth.sh: runs the real Rust pipeline (analysis only) on every fixture, copies each
# lanes.bin to fixtures\out\<name>.lanes.bin (and the import result, for the browser edition's parity test) and checks the recordings are byte-identical afterwards.
# "Continue": Windows PowerShell 5 turns a native program's stderr (the CLI's progress lines) into errors under
# "Stop". Failures are caught explicitly with $LASTEXITCODE and throw below.
$ErrorActionPreference = "Continue"
Set-Location (Join-Path $PSScriptRoot "..")
New-Item -ItemType Directory -Force fixtures\out | Out-Null
$env:FIREFIGHT_HOME = (Join-Path (Get-Location) "fixtures\out\home")
$cli = "src-tauri\target\bench-cli\firefight-cli.exe"
if (-not (Test-Path $cli)) { cargo build --manifest-path src-tauri/Cargo.toml --profile bench-cli --bin firefight-cli; if ($LASTEXITCODE -ne 0) { exit 1 } }
$files = "ff-h264-4trk.mp4", "ff-h264-4trk.mkv", "ff-hevc-3trk.mp4", "ff-mixonly.mp4"
$before = $files | ForEach-Object { (Get-FileHash "fixtures\media\$_" -Algorithm SHA256).Hash }
foreach ($f in $files) {
  $json = & $cli import "fixtures\media\$f" --no-proxy 2>$null | Out-String
  if ($LASTEXITCODE -ne 0) { throw "pipeline failed on $f" }
  $key = ($json | ConvertFrom-Json).media[0].key
  $name = $f -replace "\.mp4$", ""
  Copy-Item (Join-Path $env:FIREFIGHT_HOME "cache\$key\lanes.bin") "fixtures\out\$name.lanes.bin" -Force
  [IO.File]::WriteAllText((Join-Path (Get-Location) "fixtures\out\$name.import.json"), $json.Trim())
  Write-Host "$f -> $key"
}
$after = $files | ForEach-Object { (Get-FileHash "fixtures\media\$_" -Algorithm SHA256).Hash }
if (($before -join ",") -ne ($after -join ",")) { throw "A recording changed!" }
Write-Host "Recordings unchanged (SHA-256)."
