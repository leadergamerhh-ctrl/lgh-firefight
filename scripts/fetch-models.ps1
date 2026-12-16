# Fetches Callout's two speech models into src-tauri\resources\models (bundled with the installer). Checks SHA-256
# before keeping a file. Run at build time only: the app itself never downloads anything.
#   Accurate: ggml-small.en-q5_1.bin (~190 MB)   Fast: ggml-base.en.bin (~148 MB)   (whisper.cpp, MIT)
#   Cinematic Open's text behind the subject (Experimental): u2netp.onnx (~4.6 MB; U-2-Net weights, Apache-2.0)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root "src-tauri\resources\models"
New-Item -ItemType Directory -Force $dir | Out-Null
$base = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
$models = @(
  @{ Name = "ggml-small.en-q5_1.bin"; Sha256 = "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30"; Url = "$base/ggml-small.en-q5_1.bin" },
  @{ Name = "ggml-base.en.bin"; Sha256 = "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002"; Url = "$base/ggml-base.en.bin" },
  @{ Name = "u2netp.onnx"; Sha256 = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"; Url = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx" }
)
foreach ($m in $models) {
  $out = Join-Path $dir $m.Name
  if ((Test-Path $out) -and ((Get-FileHash $out -Algorithm SHA256).Hash.ToLower() -eq $m.Sha256)) { Write-Host "$($m.Name): already here"; continue }
  Write-Host "Downloading $($m.Name)..."
  $tmp = "$out.part"
  Invoke-WebRequest -Uri $m.Url -OutFile $tmp -UseBasicParsing
  $got = (Get-FileHash $tmp -Algorithm SHA256).Hash.ToLower()
  if ($got -ne $m.Sha256) { Remove-Item $tmp; throw "$($m.Name) failed its SHA-256 check (got $got). Nothing was kept." }
  Move-Item -Force $tmp $out
}
Write-Host "Models ready in $dir"
