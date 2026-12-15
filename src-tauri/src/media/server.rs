//! The loopback media server the viewer plays from: 127.0.0.1 only, a random port, a random token in every URL,
//! HTTP Range support (seeking), GET/HEAD only. Three routes:
//!   /{token}/c/{key}/{file}  a file from that recording's cache folder
//!   /{token}/s/{key}         the original recording itself, opened read-only (for direct playback of H.264 MP4)
//!   /{token}/x/{id}          an SFX Board library sound, by id, opened read-only
use crate::media::cache;
use axum::body::Body;
use axum::extract::{Path as AxPath, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

#[derive(Clone)]
struct S {
    token: Arc<String>,
}

pub struct Server {
    pub port: u16,
    pub token: String,
}
impl Server {
    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}/{}", self.port, self.token)
    }
}

const ORIGINS: &[&str] = &["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://localhost:1430"];

pub fn random_token() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Starts the server on its own thread and returns the port once it is listening.
pub fn start() -> std::io::Result<Server> {
    let token = random_token();
    let (tx, rx) = std::sync::mpsc::channel();
    let t2 = token.clone();
    std::thread::Builder::new().name("media-server".into()).spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("runtime");
        rt.block_on(async move {
            let listener = match tokio::net::TcpListener::bind("127.0.0.1:0").await {
                Ok(l) => l,
                Err(e) => {
                    let _ = tx.send(Err(e));
                    return;
                }
            };
            let _ = tx.send(Ok(listener.local_addr().map(|a| a.port()).unwrap_or(0)));
            let app = router(t2);
            let _ = axum::serve(listener, app).await;
        });
    })?;
    let port = rx.recv().map_err(std::io::Error::other)??;
    Ok(Server { port, token })
}

fn router(token: String) -> Router {
    Router::new()
        .route("/{token}/c/{key}/{file}", get(cache_file).head(cache_file).options(preflight))
        .route("/{token}/s/{key}", get(source_file).head(source_file).options(preflight))
        .route("/{token}/x/{id}", get(sound_file).head(sound_file).options(preflight))
        .fallback(|| async { StatusCode::NOT_FOUND })
        .with_state(S { token: Arc::new(token) })
}

fn safe_name(s: &str) -> bool {
    !s.is_empty() && s.len() < 128 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')) && !s.contains("..")
}

fn cors(h: &HeaderMap, r: &mut Response) {
    if let Some(o) = h.get(header::ORIGIN).and_then(|o| o.to_str().ok()) {
        if ORIGINS.contains(&o) {
            let hs = r.headers_mut();
            hs.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_str(o).unwrap());
            hs.insert(header::VARY, HeaderValue::from_static("Origin"));
            hs.insert(header::ACCESS_CONTROL_EXPOSE_HEADERS, HeaderValue::from_static("Content-Range, Content-Length, Accept-Ranges"));
        }
    }
}

async fn preflight(h: HeaderMap) -> Response {
    let mut r = Response::builder().status(StatusCode::NO_CONTENT).body(Body::empty()).unwrap();
    cors(&h, &mut r);
    r.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, HEAD"));
    r.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("Range"));
    r
}

fn status(code: StatusCode) -> Response {
    Response::builder().status(code).body(Body::empty()).unwrap()
}

async fn cache_file(State(s): State<S>, AxPath((token, key, file)): AxPath<(String, String, String)>, method: Method, h: HeaderMap) -> Response {
    if token != *s.token {
        return status(StatusCode::FORBIDDEN);
    }
    if !safe_name(&key) || !safe_name(&file) {
        return status(StatusCode::BAD_REQUEST);
    }
    let p = cache::dir_for(&key).join(&file);
    serve(p, method, &h).await
}

async fn source_file(State(s): State<S>, AxPath((token, key)): AxPath<(String, String)>, method: Method, h: HeaderMap) -> Response {
    if token != *s.token {
        return status(StatusCode::FORBIDDEN);
    }
    if !safe_name(&key) {
        return status(StatusCode::BAD_REQUEST);
    }
    let Some(e) = tokio::task::spawn_blocking(move || cache::load(&key)).await.ok().flatten() else { return status(StatusCode::NOT_FOUND) };
    serve(e.path, method, &h).await
}

/// A sound from SFX Board's library, by id: only files the library indexed (in folders Hayden chose), read-only.
async fn sound_file(State(s): State<S>, AxPath((token, id)): AxPath<(String, String)>, method: Method, h: HeaderMap) -> Response {
    if token != *s.token {
        return status(StatusCode::FORBIDDEN);
    }
    if !safe_name(&id) {
        return status(StatusCode::BAD_REQUEST);
    }
    let Some(p) = crate::sfxboard::path_of(&id) else { return status(StatusCode::NOT_FOUND) };
    serve(p, method, &h).await
}

fn mime(p: &std::path::Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("mp4") | Some("m4v") | Some("mov") => "video/mp4",
        Some("m4a") => "audio/mp4",
        Some("wav") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("flac") => "audio/flac",
        Some("aif") | Some("aiff") => "audio/aiff",
        Some("mkv") => "video/x-matroska",
        Some("jpg") => "image/jpeg",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

/// Parses a single `bytes=` range against a file length. None = whole file; Err = unsatisfiable.
pub fn parse_range(v: &str, len: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(r) = v.trim().strip_prefix("bytes=") else { return Ok(None) };
    let r = r.split(',').next().unwrap_or("").trim();
    let (a, b) = r.split_once('-').ok_or(())?;
    if len == 0 {
        return Err(());
    }
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let s: u64 = a.parse().map_err(|_| ())?;
        let e: u64 = if b.is_empty() { len - 1 } else { b.parse::<u64>().map_err(|_| ())?.min(len - 1) };
        (s, e)
    };
    if start > end || start >= len {
        return Err(());
    }
    Ok(Some((start, end)))
}

async fn serve(p: PathBuf, method: Method, h: &HeaderMap) -> Response {
    // Opened read-only. This server never writes, renames or deletes anything.
    let Ok(mut f) = tokio::fs::File::open(&p).await else { return status(StatusCode::NOT_FOUND) };
    let Ok(meta) = f.metadata().await else { return status(StatusCode::NOT_FOUND) };
    let len = meta.len();
    let range = match h.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        Some(v) => match parse_range(v, len) {
            Ok(r) => r,
            Err(()) => {
                let mut r = status(StatusCode::RANGE_NOT_SATISFIABLE);
                r.headers_mut().insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{len}")).unwrap());
                cors(h, &mut r);
                return r;
            }
        },
        None => None,
    };
    let (start, end, code) = match range {
        Some((s, e)) => (s, e, StatusCode::PARTIAL_CONTENT),
        None => (0, len.saturating_sub(1), StatusCode::OK),
    };
    let n = if len == 0 { 0 } else { end - start + 1 };
    let mut b = Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, mime(&p))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, n)
        .header(header::CACHE_CONTROL, "no-store");
    if code == StatusCode::PARTIAL_CONTENT {
        b = b.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
    }
    let body = if method == Method::HEAD || n == 0 {
        Body::empty()
    } else {
        if f.seek(std::io::SeekFrom::Start(start)).await.is_err() {
            return status(StatusCode::INTERNAL_SERVER_ERROR);
        }
        Body::from_stream(tokio_util::io::ReaderStream::with_capacity(f.take(n), 256 * 1024))
    };
    let mut r = b.body(body).unwrap();
    cors(h, &mut r);
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Ok(Some((0, 99))));
        assert_eq!(parse_range("bytes=900-", 1000), Ok(Some((900, 999))));
        assert_eq!(parse_range("bytes=-100", 1000), Ok(Some((900, 999))));
        assert_eq!(parse_range("bytes=0-5000", 1000), Ok(Some((0, 999))));
        assert_eq!(parse_range("bytes=1000-", 1000), Err(()));
        assert_eq!(parse_range("items=1-2", 1000), Ok(None));
    }
    #[test]
    fn names() {
        assert!(safe_name("proxy.mp4"));
        assert!(!safe_name("../x"));
        assert!(!safe_name("a/b"));
        assert!(!safe_name("a\\b"));
    }
}
