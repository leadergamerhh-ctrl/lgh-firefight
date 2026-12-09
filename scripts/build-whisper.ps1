# Builds Callout's speech engine (whisper.cpp, pinned) into src-tauri\binaries as two Tauri sidecars:
#   whisper-vk-x86_64-pc-windows-msvc.exe   Vulkan backend: runs on the Radeon 780M (any Vulkan GPU, no NVIDIA/CUDA)
#   whisper-cpu-x86_64-pc-windows-msvc.exe  CPU only (AVX2), the automatic fallback when Vulkan isn't usable
# Both are single static executables (static C runtime, no OpenMP DLL). Needs Git, CMake and Visual Studio's C++
# tools; the Vulkan one also needs the LunarG Vulkan SDK ($env:VULKAN_SDK). Build time only: never run by the app.
#   -AllowNoVulkan  without the Vulkan SDK, ship the CPU engine in both places (transcribing works, just slower)
param([switch]$AllowNoVulkan)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$Tag = "v1.9.6"
$Commit = "96ec4d9823e9d0211944172da35f9f29134af990"
$Triple = "x86_64-pc-windows-msvc"
$bin = Join-Path $root "src-tauri\binaries"
$src = Join-Path $root "build-cache\whisper.cpp-$Tag"
New-Item -ItemType Directory -Force $bin | Out-Null
if (-not (Test-Path (Join-Path $src "CMakeLists.txt"))) {
  git clone --depth 1 --branch $Tag https://github.com/ggml-org/whisper.cpp $src
  if ($LASTEXITCODE -ne 0) { throw "Couldn't download whisper.cpp $Tag" }
}
$head = (git -C $src rev-parse HEAD).Trim()
if ($head -ne $Commit) { throw "whisper.cpp $Tag is at $head, expected $Commit. Not building." }
$common = @("-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=OFF", "-DWHISPER_BUILD_TESTS=OFF", "-DWHISPER_BUILD_SERVER=OFF", "-DWHISPER_SDL2=OFF",
  "-DGGML_OPENMP=OFF", "-DGGML_NATIVE=OFF", "-DGGML_AVX=ON", "-DGGML_AVX2=ON", "-DGGML_FMA=ON", "-DGGML_F16C=ON",
  "-DCMAKE_POLICY_DEFAULT_CMP0091=NEW", "-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded")
function Build([string]$name, [string[]]$extra) {
  $b = Join-Path $src "build-$name"
  cmake -S $src -B $b @common @extra
  if ($LASTEXITCODE -ne 0) { throw "cmake configure ($name) failed" }
  cmake --build $b --config Release --target whisper-cli -j
  if ($LASTEXITCODE -ne 0) { throw "cmake build ($name) failed" }
  $exe = Get-ChildItem $b -Recurse -Filter whisper-cli.exe | Select-Object -First 1
  Copy-Item $exe.FullName (Join-Path $bin "whisper-$name-$Triple.exe") -Force
  Write-Host "whisper-$name ready"
}
Build "cpu" @()
# ggml-vulkan needs SPIRV-Headers' CMake package. The pinned CI SDK doesn't ship it in a place CMake finds, so install
# the matching pinned headers into build-cache (header only, nothing is shipped from it).
$SpvTag = "vulkan-sdk-1.4.309.0"
$SpvCommit = "09913f088a1197aba4aefd300a876b2ebbaa3391"
# Returns the folder holding SPIRV-HeadersConfig.cmake. Every tool's output goes to Out-Host: in PowerShell anything a
# function prints becomes part of its return value, which would turn the path into a wall of build log.
function SpirvHeaders {
  $s = Join-Path $root "build-cache\spirv-headers-$SpvTag"
  $inst = Join-Path $root "build-cache\spirv-headers-install"
  if (-not (Test-Path (Join-Path $s "CMakeLists.txt"))) {
    git clone --depth 1 --branch $SpvTag https://github.com/KhronosGroup/SPIRV-Headers $s | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Couldn't download SPIRV-Headers $SpvTag" }
  }
  $h = (git -C $s rev-parse HEAD).Trim()
  if ($h -ne $SpvCommit) { throw "SPIRV-Headers $SpvTag is at $h, expected $SpvCommit. Not building." }
  cmake -S $s -B (Join-Path $s "build") -DSPIRV_HEADERS_ENABLE_TESTS=OFF -DSPIRV_HEADERS_ENABLE_INSTALL=ON "-DCMAKE_INSTALL_PREFIX=$inst" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "SPIRV-Headers configure failed" }
  cmake --install (Join-Path $s "build") | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "SPIRV-Headers install failed" }
  $cfg = Get-ChildItem -Path $inst -Recurse -Filter "SPIRV-HeadersConfig.cmake" | Select-Object -First 1
  if (-not $cfg) { throw "SPIRV-Headers installed, but its CMake package isn't in $inst" }
  return $cfg.DirectoryName
}
if ($env:VULKAN_SDK) {
  # Always the pinned headers (not whatever the SDK happens to carry), so the build is the same everywhere.
  $spvDir = SpirvHeaders
  Write-Host "SPIRV-Headers package: $spvDir"
  Build "vk" @("-DGGML_VULKAN=ON", "-DSPIRV-Headers_DIR=$spvDir")
} elseif ($AllowNoVulkan) {
  Write-Warning "No Vulkan SDK: the graphics-chip engine is the CPU one. Install the LunarG Vulkan SDK for the fast build."
  Copy-Item (Join-Path $bin "whisper-cpu-$Triple.exe") (Join-Path $bin "whisper-vk-$Triple.exe") -Force
} else {
  throw "The Vulkan SDK isn't installed (VULKAN_SDK is not set). Install it from vulkan.lunarg.com, or run with -AllowNoVulkan."
}
