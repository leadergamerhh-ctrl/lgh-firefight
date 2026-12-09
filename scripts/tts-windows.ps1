# Text-to-speech for the Callout test recording on Windows, using the voices built into Windows (System.Speech).
#   powershell -File scripts/tts-windows.ps1 <list.json> <out-dir>
# list.json: [{"id": "w0001", "text": "okay", "voice": 0}, ...]. Writes <out-dir>/<id>.wav (22.05 kHz 16-bit mono),
# one word per file, so the fixture generator knows exactly where every word starts and ends.
# Voice 0 and voice 1 are the first two installed voices (e.g. Microsoft David and Microsoft Zira).
param([Parameter(Mandatory = $true)][string]$List, [Parameter(Mandatory = $true)][string]$OutDir)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$items = Get-Content -Raw -Encoding UTF8 $List | ConvertFrom-Json
New-Item -ItemType Directory -Force $OutDir | Out-Null
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name })
if ($voices.Count -eq 0) { throw "No Windows text-to-speech voices are installed." }
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($it in $items) {
  $synth.SelectVoice($voices[[int]$it.voice % $voices.Count])
  $synth.SetOutputToWaveFile((Join-Path $OutDir "$($it.id).wav"), $fmt)
  $synth.Speak([string]$it.text)
}
$synth.SetOutputToNull()
$synth.Dispose()
