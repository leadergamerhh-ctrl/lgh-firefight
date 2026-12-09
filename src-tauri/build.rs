fn main() {
    // The dev build finds the FFmpeg sidecars as binaries/ffmpeg-<target triple>.
    println!("cargo:rustc-env=FF_TARGET={}", std::env::var("TARGET").unwrap_or_default());
    tauri_build::build()
}
