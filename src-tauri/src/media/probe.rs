//! FFprobe: container, video stream and every audio stream (index, codec, channels, layout, rate, start, OBS track title).
use crate::ffmpeg::{command, Tools};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub codec: String,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub pix_fmt: String,
    /// When the first video frame plays, in the file's own timeline (OBS: 0). Older caches have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_ms: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    /// Audio-relative index (0 = first audio stream), as used by `-map 0:a:N`.
    pub index: usize,
    pub stream_index: usize,
    pub codec: String,
    pub channels: u32,
    pub sample_rate: u32,
    pub title: Option<String>,
    /// FFmpeg's name for the channel layout ("stereo", "mono", "5.1"), when the file says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_layout: Option<String>,
    /// When this stream starts, in the file's own timeline (can be before the video: AAC priming, or later: a late
    /// track). Older caches have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_ms: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeInfo {
    pub container: String,
    pub duration_ms: f64,
    pub size: u64,
    pub video: Option<VideoInfo>,
    pub audio: Vec<AudioTrack>,
}

fn parse_rate(s: &str) -> Option<(u32, u32)> {
    let (a, b) = s.split_once('/')?;
    let (a, b) = (a.trim().parse::<u32>().ok()?, b.trim().parse::<u32>().ok()?);
    if a == 0 || b == 0 {
        None
    } else {
        Some((a, b))
    }
}

/// Snaps near-standard rates (OBS writes exact ones, but some muxers round).
pub fn normalise_rate(num: u32, den: u32) -> (u32, u32) {
    let fps = num as f64 / den as f64;
    for (n, d) in [(60, 1), (60000, 1001), (30, 1), (30000, 1001), (50, 1), (25, 1), (24, 1), (24000, 1001), (120, 1), (144, 1)] {
        if (fps - n as f64 / d as f64).abs() < 0.005 {
            return (n, d);
        }
    }
    (num, den)
}

fn start_ms(s: &serde_json::Value) -> Option<f64> {
    s["start_time"].as_str().and_then(|t| t.parse::<f64>().ok()).map(|t| t * 1000.0)
}

pub fn parse(json: &str, size: u64) -> Result<ProbeInfo, String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| format!("bad ffprobe output: {e}"))?;
    let fmt = &v["format"];
    let container = fmt["format_name"].as_str().unwrap_or("").to_string();
    let mut duration_ms = fmt["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0) * 1000.0;
    let mut video = None;
    let mut audio = Vec::new();
    for s in v["streams"].as_array().cloned().unwrap_or_default() {
        match s["codec_type"].as_str() {
            Some("video") if video.is_none() && s["disposition"]["attached_pic"].as_i64() != Some(1) => {
                let (n, d) = s["r_frame_rate"].as_str().and_then(parse_rate).or_else(|| s["avg_frame_rate"].as_str().and_then(parse_rate)).unwrap_or((60, 1));
                let (n, d) = normalise_rate(n, d);
                video = Some(VideoInfo {
                    codec: s["codec_name"].as_str().unwrap_or("").to_string(),
                    width: s["width"].as_u64().unwrap_or(0) as u32,
                    height: s["height"].as_u64().unwrap_or(0) as u32,
                    fps_num: n,
                    fps_den: d,
                    pix_fmt: s["pix_fmt"].as_str().unwrap_or("").to_string(),
                    start_ms: start_ms(&s),
                });
                if duration_ms <= 0.0 {
                    duration_ms = s["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0) * 1000.0;
                }
            }
            Some("audio") => audio.push(AudioTrack {
                index: audio.len(),
                stream_index: s["index"].as_u64().unwrap_or(0) as usize,
                codec: s["codec_name"].as_str().unwrap_or("").to_string(),
                channels: s["channels"].as_u64().unwrap_or(2) as u32,
                sample_rate: s["sample_rate"].as_str().and_then(|r| r.parse().ok()).unwrap_or(48000),
                title: s["tags"]["title"].as_str().or_else(|| s["tags"]["TITLE"].as_str()).or_else(|| s["tags"]["handler_name"].as_str().filter(|h| !h.starts_with("SoundHandler") && !h.is_empty())).map(|t| t.to_string()),
                channel_layout: s["channel_layout"].as_str().filter(|l| !l.is_empty()).map(|l| l.to_string()),
                start_ms: start_ms(&s),
            }),
            _ => {}
        }
    }
    if video.is_none() && audio.is_empty() {
        return Err("no video or audio streams".into());
    }
    Ok(ProbeInfo { container, duration_ms, size, video, audio })
}

pub fn probe(tools: &Tools, path: &Path) -> Result<ProbeInfo, String> {
    let size = std::fs::metadata(path).map_err(|e| format!("can't read the file: {e}"))?.len();
    let out = command(&tools.ffprobe)
        .args(["-v", "error", "-show_streams", "-show_format", "-of", "json"])
        .arg(path)
        .output()
        .map_err(|e| format!("FFprobe could not start: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    parse(&String::from_utf8_lossy(&out.stdout), size)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_obs_style_streams() {
        let j = r#"{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"r_frame_rate":"60000/1001","pix_fmt":"yuv420p"},
        {"index":1,"codec_type":"audio","codec_name":"aac","channels":2,"sample_rate":"48000","tags":{"title":"Game"}},
        {"index":2,"codec_type":"audio","codec_name":"aac","channels":1,"sample_rate":"48000","tags":{"handler_name":"Mic"}},
        {"index":3,"codec_type":"audio","codec_name":"aac","channels":2,"sample_rate":"48000","tags":{"handler_name":"SoundHandler"}}],
        "format":{"format_name":"mov,mp4,m4a,3gp,3g2,mj2","duration":"12.5"}}"#;
        let p = parse(j, 100).unwrap();
        let v = p.video.unwrap();
        assert_eq!((v.fps_num, v.fps_den), (60000, 1001));
        assert_eq!(p.audio.len(), 3);
        assert_eq!(p.audio[0].title.as_deref(), Some("Game"));
        assert_eq!(p.audio[1].title.as_deref(), Some("Mic"));
        assert_eq!(p.audio[2].title, None);
        assert_eq!(p.audio[2].index, 2);
        assert_eq!(p.duration_ms, 12500.0);
    }

    #[test]
    fn keeps_each_streams_layout_and_start() {
        let j = r#"{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":160,"height":90,"r_frame_rate":"60/1","pix_fmt":"yuv420p","start_time":"0.000000"},
        {"index":1,"codec_type":"audio","codec_name":"aac","channels":2,"channel_layout":"stereo","sample_rate":"48000","start_time":"-0.021000"},
        {"index":2,"codec_type":"audio","codec_name":"aac","channels":1,"channel_layout":"mono","sample_rate":"44100","start_time":"0.099000"},
        {"index":3,"codec_type":"audio","codec_name":"aac","channels":2,"sample_rate":"48000"}],
        "format":{"format_name":"matroska,webm","duration":"8.0"}}"#;
        let p = parse(j, 100).unwrap();
        assert_eq!(p.video.unwrap().start_ms, Some(0.0));
        assert_eq!((p.audio[0].channel_layout.as_deref(), p.audio[0].start_ms), (Some("stereo"), Some(-21.0)));
        assert_eq!((p.audio[1].channel_layout.as_deref(), p.audio[1].sample_rate, p.audio[1].start_ms), (Some("mono"), 44100, Some(99.0)));
        assert_eq!((p.audio[2].channel_layout.as_deref(), p.audio[2].start_ms), (None, None));
        // A cache written before these fields existed still reads.
        let old: AudioTrack = serde_json::from_str(r#"{"index":0,"streamIndex":1,"codec":"aac","channels":2,"sampleRate":48000,"title":null}"#).unwrap();
        assert_eq!((old.channel_layout, old.start_ms), (None, None));
    }
    #[test]
    fn snaps_rates() {
        assert_eq!(normalise_rate(5994, 100), (60000, 1001));
        assert_eq!(normalise_rate(60, 1), (60, 1));
    }
}
