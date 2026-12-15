//! Is the game HUD on screen? Fortnite's HUD is static, sharp-edged UI in fixed corners (minimap, health/shield,
//! hotbar, kill feed). A region counts as HUD when, while the middle of the picture moves, it stays still and is
//! full of sharp edges. Replay Mode captures have none of that.
use super::features::{region_diff, region_static_edges, CENTRE, HUD_REGIONS};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Hud {
    None,
    Partial,
    Full,
}

/// One frame-to-frame step: which HUD regions looked like HUD, and whether the middle moved (so the test means something).
#[derive(Clone, Copy, Debug, Default)]
pub struct HudStep {
    pub regions: [bool; 4],
    pub centre_moved: bool,
    /// Even with a still middle: regions much sharper than the middle (a weaker hint).
    pub edgy: [bool; 4],
}

pub fn step(prev: &[u8], cur: &[u8]) -> HudStep {
    let centre_diff = region_diff(prev, cur, CENTRE);
    let centre_still = region_static_edges(prev, cur, CENTRE);
    let mut s = HudStep { centre_moved: centre_diff > 3.0, ..Default::default() };
    for (i, r) in HUD_REGIONS.iter().enumerate() {
        // Still, sharp pixels: a HUD panel keeps them while the picture moves, even if it only fills part of the corner.
        let still = region_static_edges(prev, cur, *r);
        s.regions[i] = still > 0.04 && still > centre_still * 2.5 + 0.015;
        s.edgy[i] = still > 0.08 && still > centre_still * 2.5 + 0.03;
    }
    s
}

/// The verdict for a window of steps: (hud, confidence 0–1).
pub fn classify(steps: &[HudStep]) -> (Hud, f32) {
    if steps.is_empty() {
        return (Hud::None, 0.0);
    }
    let informative: Vec<&HudStep> = steps.iter().filter(|s| s.centre_moved).collect();
    let (count, n): (Vec<f32>, f32) = if informative.len() * 3 >= steps.len() {
        ((0..4).map(|i| informative.iter().filter(|s| s.regions[i]).count() as f32 / informative.len() as f32).collect(), informative.len() as f32)
    } else {
        ((0..4).map(|i| steps.iter().filter(|s| s.edgy[i]).count() as f32 / steps.len() as f32).collect(), steps.len() as f32 * 0.5)
    };
    let strong = count.iter().filter(|&&c| c >= 0.6).count();
    let some = count.iter().filter(|&&c| c >= 0.4).count();
    let hud = if strong >= 3 { Hud::Full } else if some >= 1 { Hud::Partial } else { Hud::None };
    // Confidence: how clear-cut the region votes were, scaled down for very short evidence.
    let clarity = count.iter().map(|c| ((c - 0.5).abs() * 2.0).min(1.0)).sum::<f32>() / 4.0;
    let amount = (n / 6.0).min(1.0);
    (hud, (clarity * (0.5 + 0.5 * amount)).clamp(0.0, 1.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cinematic::features::{GH, GW};

    fn noise(seed: u32) -> Vec<u8> {
        let mut x = seed.wrapping_mul(2654435761).max(1);
        (0..GW * GH)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                (x % 256) as u8
            })
            .collect()
    }
    /// Draw a static, sharp-edged "HUD" (stripes) into every HUD region of `f`.
    fn with_hud(mut f: Vec<u8>) -> Vec<u8> {
        for r in HUD_REGIONS {
            for y in (r.1 * GH as f32) as usize..((r.3 * GH as f32) as usize).min(GH) {
                for x in (r.0 * GW as f32) as usize..((r.2 * GW as f32) as usize).min(GW) {
                    f[y * GW + x] = if (x / 3 + y / 3) % 2 == 0 { 20 } else { 230 };
                }
            }
        }
        f
    }

    #[test]
    fn static_corners_over_a_moving_middle_are_hud() {
        let frames: Vec<Vec<u8>> = (0..8).map(|i| with_hud(noise(i + 1))).collect();
        let steps: Vec<HudStep> = frames.windows(2).map(|w| step(&w[0], &w[1])).collect();
        let (h, c) = classify(&steps);
        assert_eq!(h, Hud::Full);
        assert!(c > 0.7);
        let plain: Vec<Vec<u8>> = (0..8).map(|i| noise(i + 1)).collect();
        let steps: Vec<HudStep> = plain.windows(2).map(|w| step(&w[0], &w[1])).collect();
        assert_eq!(classify(&steps).0, Hud::None);
        assert_eq!(classify(&[]), (Hud::None, 0.0));
    }
}
