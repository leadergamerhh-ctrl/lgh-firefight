# Fetches the pinned FFmpeg/FFprobe build (Windows x64, gyan.dev essentials 9.1, includes the AMD AMF encoders)
# into src-tauri\binaries with Tauri's sidecar names. Checks SHA-256 before using it. Never run by the app.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$Version = "9.1"
$Url = "https://github.com/GyanD/codexffmpeg/releases/download/$Version/ffmpeg-$Version-essentials_build.zip"
$Sha256 = "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"
$Triple = "x86_64-pc-windows-msvc"
$bin = Join-Path $root "src-tauri\binaries"
$dl = Join-Path $root "build-cache\downloads"
New-Item -ItemType Directory -Force $bin, $dl | Out-Null
$zip = Join-Path $dl "ffmpeg-$Version-essentials_build.zip"
if (-not (Test-Path $zip)) {
  Write-Host "Downloading FFmpeg $Version..."
  Invoke-WebRequest -Uri $Url -OutFile $zip -UseBasicParsing
}
$actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($actual -ne $Sha256) { Remove-Item $zip; throw "FFmpeg download failed its SHA-256 check (got $actual). Nothing was installed." }
$x = Join-Path $dl "ffmpeg-$Version-x"
if (Test-Path $x) { Remove-Item -Recurse -Force $x }
Expand-Archive $zip -DestinationPath $x
$src = Get-ChildItem $x -Recurse -Filter ffmpeg.exe | Select-Object -First 1
Copy-Item $src.FullName (Join-Path $bin "ffmpeg-$Triple.exe") -Force
Copy-Item (Join-Path $src.DirectoryName "ffprobe.exe") (Join-Path $bin "ffprobe-$Triple.exe") -Force
Remove-Item -Recurse -Force $x
& (Join-Path $bin "ffmpeg-$Triple.exe") -hide_banner -version | Select-Object -First 1
$amf = (& (Join-Path $bin "ffmpeg-$Triple.exe") -hide_banner -encoders) -match "h264_amf"
Write-Host ("h264_amf encoder in this build: " + [bool]$amf)
