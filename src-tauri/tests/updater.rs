//! The real updater (tauri-plugin-updater) against a local stand-in for the installers repo, with a throwaway test
//! key (tests/fixtures/update). Checks the parts that keep Hayden safe: a newer signed build is found and verified;
//! a tampered download, a build signed with another key, and an old build relabelled as new are all refused; the
//! current version is "up to date"; a signature that names no version is refused. Nothing here leaves 127.0.0.1.
use axum::{http::StatusCode, routing::get, Router};
use serde_json::{json, Value};
use std::path::Path;
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::App;
use tauri_plugin_updater::UpdaterExt;

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/update").join(name)).unwrap()
}
fn text(name: &str) -> String {
    String::from_utf8(fixture(name)).unwrap().trim().to_string()
}

/// Serves `latest.json` (from the fixture, rewritten to point here) and the download.
async fn serve(manifest: impl FnOnce(&str) -> Value, download: Vec<u8>) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let m = manifest(&base).to_string();
    let app = Router::new()
        .route("/latest.json", get(move || async move { (StatusCode::OK, [("content-type", "application/json")], m) }))
        .route("/Firefight_2.0.0_x64-setup.exe", get(move || async move { download }));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

/// The release manifest scripts/release-manifest.mjs writes (src/release.test.ts keeps the fixture in step with it).
fn manifest_at(base: &str, signature_of: Option<&str>) -> Value {
    let mut m: Value = serde_json::from_slice(&fixture("latest.json")).unwrap();
    for key in ["windows-x86_64-nsis", "windows-x86_64"] {
        m["platforms"][key]["url"] = json!(format!("{base}/Firefight_2.0.0_x64-setup.exe"));
        if let Some(f) = signature_of {
            m["platforms"][key]["signature"] = json!(text(f));
        }
    }
    m
}

/// A mock Firefight at `version`, configured like tauri.conf.json except: the local address (plain http, test only)
/// and, unless `real_key`, the test key.
fn app(version: &str, base: &str, real_key: bool) -> App<MockRuntime> {
    let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let mut up = conf["plugins"]["updater"].clone();
    up["endpoints"] = json!([format!("{base}/latest.json")]);
    up["dangerousInsecureTransportProtocol"] = json!(true);
    if !real_key {
        up["pubkey"] = json!(text("test-only.key.pub"));
    }
    let mut ctx = mock_context(noop_assets());
    ctx.config_mut().plugins.0.insert("updater".into(), up);
    ctx.package_info_mut().version = version.parse().unwrap();
    mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(ctx).unwrap()
}

async fn check(a: &App<MockRuntime>) -> Option<tauri_plugin_updater::Update> {
    // The Windows entry: what the installed app looks up (this test runs on Linux too).
    a.updater_builder().target("windows-x86_64").build().unwrap().check().await.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_newer_signed_build_is_found_downloaded_and_verified() {
    let base = serve(|b| manifest_at(b, None), fixture("payload.bin")).await;
    let a = app("1.1.5", &base, false);
    let u = check(&a).await.expect("2.0.0 is newer than 1.1.5");
    assert_eq!(u.version, "2.0.0");
    assert_eq!(u.current_version, "1.1.5");
    assert_eq!(u.body.as_deref(), Some("• Updates install themselves\n• Faster Callout"));
    let mut seen = 0usize;
    let bytes = u.download(|n, _| seen += n, || {}).await.expect("signature matches");
    assert_eq!(bytes, fixture("payload.bin"));
    assert_eq!(seen, bytes.len());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_current_version_is_up_to_date_and_older_ones_are_never_offered() {
    let base = serve(|b| manifest_at(b, None), fixture("payload.bin")).await;
    assert!(check(&app("2.0.0", &base, false)).await.is_none());
    assert!(check(&app("2.0.1", &base, false)).await.is_none(), "no downgrades");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tampered_download_is_refused() {
    let mut bad = fixture("payload.bin");
    bad[0] ^= 1;
    let base = serve(|b| manifest_at(b, None), bad).await;
    let u = check(&app("1.1.5", &base, false)).await.unwrap();
    assert!(u.download(|_, _| {}, || {}).await.is_err(), "a changed byte must fail the signature check");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_build_signed_with_another_key_is_refused() {
    // Firefight's real key (tauri.conf.json) against a build signed with the test key: refused. Only CI can sign.
    let base = serve(|b| manifest_at(b, None), fixture("payload.bin")).await;
    let u = check(&app("1.1.5", &base, true)).await.unwrap();
    assert!(u.download(|_, _| {}, || {}).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_old_build_relabelled_as_new_is_refused() {
    // A genuine, correctly signed 1.5.0 build announced as 2.0.0 (a downgrade attack): requireSignedVersion refuses it.
    let base = serve(|b| manifest_at(b, Some("payload-old.bin.sig")), fixture("payload-old.bin")).await;
    let u = check(&app("1.1.5", &base, false)).await.unwrap();
    let err = u.download(|_, _| {}, || {}).await.expect_err("signed for 1.5.0, not 2.0.0");
    assert!(err.to_string().to_lowercase().contains("version"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_signature_that_names_no_version_is_refused() {
    // Correct key and bytes, but signed without --app-version: requireSignedVersion refuses it, so every update must
    // be bound to the version it claims (CI signs with --app-version).
    let base = serve(|b| manifest_at(b, Some("payload-unversioned.bin.sig")), fixture("payload-unversioned.bin")).await;
    let u = check(&app("1.1.5", &base, false)).await.unwrap();
    assert!(u.download(|_, _| {}, || {}).await.is_err());
}

/// Eclipse Slash 2.0 (ECLIPSE_SLASH M5): an installed Firefight 1.1.x, with the same updater settings it shipped with,
/// finds the renamed 2.0 installer (`Eclipse-Slash_<v>_x64-setup.exe`, the name CI publishes) at the unchanged
/// endpoint and verifies it with the unchanged key.
#[tokio::test(flavor = "multi_thread")]
async fn firefight_1_1_finds_and_verifies_the_renamed_eclipse_slash_installer() {
    const NAME: &str = "Eclipse-Slash_2.0.0_x64-setup.exe";
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let mut m: Value = serde_json::from_slice(&fixture("latest.json")).unwrap();
    for key in ["windows-x86_64-nsis", "windows-x86_64"] {
        m["platforms"][key]["url"] = json!(format!("{base}/{NAME}"));
    }
    let m = m.to_string();
    let payload = fixture("payload.bin");
    let router = Router::new()
        .route("/latest.json", get(move || async move { (StatusCode::OK, [("content-type", "application/json")], m) }))
        .route(&format!("/{NAME}"), get(move || async move { payload }));
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

    let a = app("1.1.18", &base, false);
    let u = check(&a).await.expect("2.0.0 is newer than 1.1.18");
    assert_eq!(u.version, "2.0.0");
    assert!(u.download_url.as_str().ends_with(NAME), "{}", u.download_url);
    let bytes = u.download(|_, _| {}, || {}).await.expect("signature matches");
    assert_eq!(bytes, fixture("payload.bin"));
}
