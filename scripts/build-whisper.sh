#!/usr/bin/env bash
# Linux/CI twin of build-whisper.ps1: builds Callout's speech engine (whisper.cpp, pinned tag + commit) and installs
# it as the two Tauri sidecars. On Linux both names point at the CPU build (the Vulkan one is the Windows build's).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tag="v1.9.6"
commit="96ec4d9823e9d0211944172da35f9f29134af990"
triple="$(rustc -vV | sed -n 's/^host: //p')"
src="$root/build-cache/whisper.cpp-$tag"
bin="$root/src-tauri/binaries"
mkdir -p "$bin" "$root/build-cache"
if [ ! -f "$src/CMakeLists.txt" ]; then
  git clone -q --depth 1 --branch "$tag" https://github.com/ggml-org/whisper.cpp "$src"
fi
head="$(git -C "$src" rev-parse HEAD)"
[ "$head" = "$commit" ] || { echo "whisper.cpp $tag is at $head, expected $commit. Not building." >&2; exit 1; }
exe="$src/build-cpu/bin/whisper-cli"
if [ ! -x "$exe" ]; then
  cmake -S "$src" -B "$src/build-cpu" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF \
    -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON >/dev/null
  cmake --build "$src/build-cpu" --config Release --target whisper-cli -j "$(nproc)" >/dev/null
fi
cp -f "$exe" "$bin/whisper-cpu-$triple"
cp -f "$exe" "$bin/whisper-vk-$triple"
echo "Speech engine ready (whisper.cpp $tag, CPU) for $triple"
