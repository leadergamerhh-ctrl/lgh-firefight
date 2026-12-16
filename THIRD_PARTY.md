# Third-party software in Firefight

Everything below is bundled into the app or used to build it. At runtime Firefight downloads only its own updates
(when allowed in Settings → Updates), from https://github.com/leadergamerhh-ctrl/lgh-firefight-releases.

## Bundled programs

| What | Version | Licence | Source | Notes |
|---|---|---|---|---|
| FFmpeg + FFprobe (Windows x64, gyan.dev "essentials" build) | 9.1 | GPL-3.0 (this build includes GPL components) | https://github.com/GyanD/codexffmpeg/releases/tag/9.1 · source: https://ffmpeg.org/download.html | Shipped as separate sidecar programs (`ffmpeg.exe`, `ffprobe.exe`) that Firefight runs. `scripts/fetch-ffmpeg.ps1` pins the zip by SHA-256 `b9bbbb3a…58fd`. Includes the AMD AMF encoders and D3D11VA decoding. Its own licence files come inside the zip. |
| whisper.cpp `whisper-cli` (Callout's speech engine), two builds: Vulkan (`whisper-vk.exe`) and processor-only AVX2 (`whisper-cpu.exe`) | v1.9.6 (commit `96ec4d98…0af990`) | MIT | https://github.com/ggml-org/whisper.cpp | Built from the pinned source by `scripts/build-whisper.ps1` in CI (the commit is checked before building). Static, no CUDA/NVIDIA. Runs offline on the recording's voice tracks only. |
| SPIRV-Headers (build time only, for the Vulkan speech engine) | tag `vulkan-sdk-1.4.309.0` (commit `09913f08…aa3391`) | MIT-style (Khronos) | https://github.com/KhronosGroup/SPIRV-Headers | Header files used while compiling `whisper-vk.exe` when the Vulkan SDK lacks them. Commit checked; nothing from it is shipped as a separate file. |
| Speech model "Accurate": `ggml-small.en-q5_1.bin` (OpenAI Whisper small.en, quantised) | 190,098,681 bytes · SHA-256 `bfdff489…478ad30` | MIT | https://huggingface.co/ggerganov/whisper.cpp | Fetched at build time by `scripts/fetch-models.ps1`, hash checked, bundled with the installer. Never downloaded by the app. |
| Speech model "Fast": `ggml-base.en.bin` (OpenAI Whisper base.en) | 147,964,211 bytes · SHA-256 `a03779c8…36c6d002` | MIT | https://huggingface.co/ggerganov/whisper.cpp | As above. |
| Segmentation model `u2netp.onnx` (U²-Net-p, salient-object detection; Cinematic Open's Experimental "text behind the character") | 4,574,861 bytes · SHA-256 `309c8469…c76f4ddd8` (MD5 `8e83ca70…84806`, as published by rembg) | Apache-2.0 (U-2-Net weights by Xuebin Qin et al.); the ONNX export is distributed by rembg (MIT) | https://github.com/xuebinqin/U-2-Net · file from https://github.com/danielgatis/rembg/releases/tag/v0.0.0 | Fetched at build time by `scripts/fetch-models.*`, hash checked, bundled with the installer. Never downloaded by the app. Runs on the processor (tract); used only when Hayden ticks the effect on a shot. |
| Microsoft Edge WebView2 runtime | part of Windows 11 | Microsoft licence | Windows | Not bundled. The installer skips it because Windows 11 already has it. |

## Fonts (bundled; no web fonts)

| Font | Package | Licence |
|---|---|---|
| Chakra Petch (headings, wordmark) | @fontsource/chakra-petch 5.2.6 | SIL Open Font License 1.1 |
| Inter (interface text) | @fontsource/inter 5.3.0 | SIL Open Font License 1.1 |
| JetBrains Mono (timecodes, chips) | @fontsource/jetbrains-mono 5.3.0 | SIL Open Font License 1.1 |

## Interface libraries (JavaScript)

| Package | Version | Licence |
|---|---|---|
| react, react-dom | 18.3.1 | MIT |
| zustand | 5.1.0 | MIT |
| @tauri-apps/api | 2.13.0 | Apache-2.0 OR MIT |
| @tauri-apps/plugin-dialog | 2.9.0 | MIT OR Apache-2.0 |

## Core libraries (Rust)

| Crate | Version | Licence | Used for |
|---|---|---|---|
| tauri | 2.13.0 | Apache-2.0 OR MIT | App shell, window, IPC |
| tauri-plugin-dialog | 2.9.0 | Apache-2.0 OR MIT | Open/save dialogs |
| tauri-plugin-updater | 2.14.1 | Apache-2.0 OR MIT | Update check, signed download and install (brings reqwest + rustls for HTTPS, minisign-verify for signatures) |
| tokio, tokio-util | 1.54.1, 0.7.20 | MIT | Async runtime for the loopback media server |
| axum | 0.8.9 | MIT | Loopback (127.0.0.1) media server with byte ranges |
| serde, serde_json | 1.0.230, 1.0.157 | MIT OR Apache-2.0 | Project files, cache index |
| realfft | 3.5.1 | MIT | Spectral features for analysis |
| sha2, hex | 0.10.9, 0.4.3 | MIT OR Apache-2.0 | Content fingerprints (cache keys) |
| sysinfo | 0.37.2 | MIT | Free disk space and memory checks |
| dirs | 6.0.0 | MIT OR Apache-2.0 | `%LOCALAPPDATA%` location |
| flate2 | 1.1.11 | MIT OR Apache-2.0 | Gzipped transcripts in the cache |
| tract-onnx (and its tract-* crates) | 0.23.11 | MIT OR Apache-2.0 | Runs the bundled segmentation model on the processor (pure Rust; no GPU vendor, no extra DLL) |
| uuid, parking_lot, percent-encoding, thiserror | 1.29.3, 0.12.5, 2.3.2, 2.0.21 | MIT / Apache-2.0 | Utilities |

Their own dependencies are listed in `src-tauri/Cargo.lock` and `package-lock.json`. All are permissive (MIT,
Apache-2.0, BSD, ISC, Zlib, Unicode).

## Build and test tools only (not shipped)

TypeScript 5.9, Vite 8, Vitest 5, fast-check 4, Playwright 1.63, ESLint 10, Prettier 3, jsdom, Testing Library,
@tauri-apps/cli 2.13. All use MIT, Apache-2.0 or BSD licences.

Callout's speech test fixture is voiced at test time only, never shipped: on Linux/CI by Piper 1.9.0 (`piper-tts`,
MIT; voices `en_US-lessac-medium` and `en_GB-alan-medium` from https://huggingface.co/rhasspy/piper-voices, SHA-256
checked by `scripts/setup-tts.sh`), on Windows by the built-in Windows voices (System.Speech). The Vulkan SDK (LunarG
1.4.309.0) is used in CI only, to compile the Vulkan speech engine.

## Original work

Everything else is original LGH Studios work:
- the Firefight name and logo;
- the Night Drop interface;
- the swipe sounds, which are synthesised live with Web Audio (no sound files);
- the icons and the test recordings, which are generated by `scripts/make-fixtures.mjs` from tones and noise.

No game footage, game audio or other creators' assets are included.
