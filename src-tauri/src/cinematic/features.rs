//! What one 320×180 frame looks like (and how it moved since the last one), for Cinematic Open's shot finder.
//! Everything here is plain arithmetic on pixels: no models, deterministic, the same on every PC.

pub const W: usize = 320;
pub const H: usize = 180;
/// The half-size grey picture used for motion and texture.
pub const GW: usize = 160;
pub const GH: usize = 90;

/// A rectangle as fractions of the frame: (x0, y0, x1, y1).
pub type Rect = (f32, f32, f32, f32);

/// Where Fortnite keeps its HUD: minimap top-right, health/shield bottom-left, hotbar bottom-right, kill feed left.
pub const HUD_REGIONS: [Rect; 4] = [(0.80, 0.0, 1.0, 0.30), (0.0, 0.78, 0.32, 1.0), (0.62, 0.80, 1.0, 1.0), (0.0, 0.30, 0.24, 0.56)];
pub const CENTRE: Rect = (0.30, 0.25, 0.70, 0.75);

/// Grey (luma) half-size copy of an RGB frame.
pub fn grey(rgb: &[u8]) -> Vec<u8> {
    let mut g = vec![0u8; GW * GH];
    for y in 0..GH {
        for x in 0..GW {
            let mut s = 0u32;
            for (dy, dx) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                let i = ((y * 2 + dy) * W + x * 2 + dx) * 3;
                s += (rgb[i] as u32 * 77 + rgb[i + 1] as u32 * 150 + rgb[i + 2] as u32 * 29) >> 8;
            }
            g[y * GW + x] = (s / 4) as u8;
        }
    }
    g
}

fn bounds(r: Rect) -> (usize, usize, usize, usize) {
    ((r.0 * GW as f32) as usize, (r.1 * GH as f32) as usize, ((r.2 * GW as f32) as usize).min(GW), ((r.3 * GH as f32) as usize).min(GH))
}

/// Mean absolute grey change inside a region.
pub fn region_diff(a: &[u8], b: &[u8], r: Rect) -> f32 {
    let (x0, y0, x1, y1) = bounds(r);
    let mut s = 0u64;
    for y in y0..y1 {
        for x in x0..x1 {
            s += a[y * GW + x].abs_diff(b[y * GW + x]) as u64;
        }
    }
    s as f32 / ((x1 - x0) * (y1 - y0)).max(1) as f32
}

/// Share of pixels in a region on a sharp edge (gradient > 40).
pub fn region_edges(g: &[u8], r: Rect) -> f32 {
    let (x0, y0, x1, y1) = bounds(r);
    let (x0, y0, x1, y1) = (x0.max(1), y0.max(1), x1.min(GW - 1), y1.min(GH - 1));
    let mut e = 0u32;
    let mut n = 0u32;
    for y in y0..y1 {
        for x in x0..x1 {
            let gx = g[y * GW + x + 1] as i32 - g[y * GW + x - 1] as i32;
            let gy = g[(y + 1) * GW + x] as i32 - g[(y - 1) * GW + x] as i32;
            if gx.abs() + gy.abs() > 40 {
                e += 1;
            }
            n += 1;
        }
    }
    e as f32 / n.max(1) as f32
}

/// Share of pixels in a region that sit on a sharp edge AND did not change between the two frames (|diff| < 8).
/// HUD panels are full of these even when the picture around them moves; moving scenery has almost none.
pub fn region_static_edges(prev: &[u8], cur: &[u8], r: Rect) -> f32 {
    let (x0, y0, x1, y1) = bounds(r);
    let (x0, y0, x1, y1) = (x0.max(1), y0.max(1), x1.min(GW - 1), y1.min(GH - 1));
    let mut e = 0u32;
    let mut n = 0u32;
    for y in y0..y1 {
        for x in x0..x1 {
            let i = y * GW + x;
            let gx = cur[i + 1] as i32 - cur[i - 1] as i32;
            let gy = cur[i + GW] as i32 - cur[i - GW] as i32;
            if gx.abs() + gy.abs() > 40 && prev[i].abs_diff(cur[i]) < 8 {
                e += 1;
            }
            n += 1;
        }
    }
    e as f32 / n.max(1) as f32
}

/// The camera's movement between two grey frames: best whole-frame shift (dx, dy, in 160-px units) and zoom
/// (> 1: pushing in), from a coarse search on an 80×45 copy. `residual` is what's left unexplained (0–255).
#[derive(Clone, Copy, Debug, Default)]
pub struct CamStep {
    pub dx: f32,
    pub dy: f32,
    pub zoom: f32,
    pub residual: f32,
}

fn quarter(g: &[u8]) -> Vec<f32> {
    let (w, h) = (GW / 2, GH / 2);
    let mut q = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let s = g[y * 2 * GW + x * 2] as u32 + g[y * 2 * GW + x * 2 + 1] as u32 + g[(y * 2 + 1) * GW + x * 2] as u32 + g[(y * 2 + 1) * GW + x * 2 + 1] as u32;
            q[y * w + x] = s as f32 / 4.0;
        }
    }
    q
}

fn sample(q: &[f32], w: usize, h: usize, x: f32, y: f32) -> Option<f32> {
    if x < 0.0 || y < 0.0 || x > (w - 1) as f32 || y > (h - 1) as f32 {
        return None;
    }
    let (x0, y0) = (x.floor() as usize, y.floor() as usize);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    let (fx, fy) = (x - x0 as f32, y - y0 as f32);
    Some(q[y0 * w + x0] * (1.0 - fx) * (1.0 - fy) + q[y0 * w + x1] * fx * (1.0 - fy) + q[y1 * w + x0] * (1.0 - fx) * fy + q[y1 * w + x1] * fx * fy)
}

/// Mean |a(p) − b(T(p))| over the inner area, where T scales about the centre by `z` then shifts by (dx, dy).
fn cost(a: &[f32], b: &[f32], w: usize, h: usize, dx: f32, dy: f32, z: f32) -> f32 {
    let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
    let mut s = 0f32;
    let mut n = 0u32;
    for y in (6..h - 6).step_by(2) {
        for x in (6..w - 6).step_by(2) {
            let bx = cx + (x as f32 - cx) * z + dx;
            let by = cy + (y as f32 - cy) * z + dy;
            if let Some(v) = sample(b, w, h, bx, by) {
                s += (a[y * w + x] - v).abs();
                n += 1;
            }
        }
    }
    if n < 50 {
        f32::INFINITY
    } else {
        s / n as f32
    }
}

pub fn cam_step(a: &[u8], b: &[u8]) -> CamStep {
    let (qa, qb) = (quarter(a), quarter(b));
    let (w, h) = (GW / 2, GH / 2);
    // Start from "no movement" and only move away for a clearly better match (flat pictures stay still).
    let mut best = (cost(&qa, &qb, w, h, 0.0, 0.0, 1.0), 0f32, 0f32, 1f32);
    for dy in -4..=4 {
        for dx in -6..=6 {
            let c = cost(&qa, &qb, w, h, dx as f32, dy as f32, 1.0);
            if c < best.0 - 0.05 {
                best = (c, dx as f32, dy as f32, 1.0);
            }
        }
    }
    // Refine: half-pixel shifts and a few zooms around the best shift.
    let (_, bx, by, _) = best;
    for z in [0.94f32, 0.96, 0.98, 0.99, 1.0, 1.01, 1.02, 1.04, 1.06] {
        for ddy in [-0.5f32, 0.0, 0.5] {
            for ddx in [-0.5f32, 0.0, 0.5] {
                let c = cost(&qa, &qb, w, h, bx + ddx, by + ddy, z);
                if c < best.0 - 0.02 {
                    best = (c, bx + ddx, by + ddy, z);
                }
            }
        }
    }
    // b(T(p)) ≈ a(p) with z > 1 means b is a magnified a: the camera pushed in (zoom > 1).
    CamStep { dx: best.1 * 2.0, dy: best.2 * 2.0, zoom: best.3, residual: best.0 }
}

/// Looks of one frame (all 0–1 unless stated).
#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    pub brightness: f32,
    pub contrast: f32,
    /// Hasler–Süsstrunk colourfulness, /100.
    pub colourful: f32,
    /// Mean hue (degrees) of saturated pixels, or −1 when the picture is mostly grey.
    pub hue: f32,
    pub sharp: f32,
    pub silhouette: f32,
    pub figure: f32,
    pub sky: f32,
    pub white: bool,
    pub black: bool,
}

pub fn look(rgb: &[u8], g: &[u8]) -> Look {
    let n = (W * H) as f32;
    let (mut srg, mut syb, mut srg2, mut syb2) = (0f64, 0f64, 0f64, 0f64);
    let (mut hx, mut hy, mut hn) = (0f64, 0f64, 0u32);
    for p in rgb.chunks_exact(3) {
        let (r, gg, b) = (p[0] as f64, p[1] as f64, p[2] as f64);
        let rg = r - gg;
        let yb = 0.5 * (r + gg) - b;
        srg += rg;
        syb += yb;
        srg2 += rg * rg;
        syb2 += yb * yb;
        let mx = r.max(gg).max(b);
        let mn = r.min(gg).min(b);
        if mx > 40.0 && (mx - mn) / mx > 0.35 {
            let d = mx - mn;
            let hue = if mx == r { 60.0 * (((gg - b) / d) % 6.0) } else if mx == gg { 60.0 * ((b - r) / d + 2.0) } else { 60.0 * ((r - gg) / d + 4.0) };
            let a = hue.to_radians();
            hx += a.cos();
            hy += a.sin();
            hn += 1;
        }
    }
    let nf = n as f64;
    let (mrg, myb) = (srg / nf, syb / nf);
    let (vrg, vyb) = (srg2 / nf - mrg * mrg, syb2 / nf - myb * myb);
    let colourful = ((vrg.max(0.0) + vyb.max(0.0)).sqrt() + 0.3 * (mrg * mrg + myb * myb).sqrt()) / 100.0;
    let hue = if hn as f32 > n * 0.08 {
        let a = hy.atan2(hx).to_degrees();
        (if a < 0.0 { a + 360.0 } else { a }) as f32
    } else {
        -1.0
    };
    let gn = (GW * GH) as f32;
    let mean = g.iter().map(|&v| v as f32).sum::<f32>() / gn;
    let var = g.iter().map(|&v| (v as f32 - mean).powi(2)).sum::<f32>() / gn;
    // Sharpness: Laplacian variance, squashed to 0–1.
    let mut lap = Vec::with_capacity(GW * GH);
    for y in 1..GH - 1 {
        for x in 1..GW - 1 {
            let c = g[y * GW + x] as f32 * 4.0;
            lap.push(c - g[y * GW + x - 1] as f32 - g[y * GW + x + 1] as f32 - g[(y - 1) * GW + x] as f32 - g[(y + 1) * GW + x] as f32);
        }
    }
    let lm = lap.iter().sum::<f32>() / lap.len() as f32;
    let lv = lap.iter().map(|v| (v - lm).powi(2)).sum::<f32>() / lap.len() as f32;
    let sharp = (lv.max(1.0).ln() / 8.0).clamp(0.0, 1.0);
    // Silhouette: a dark mass in the centre third against a brighter surround.
    let (cx0, cy0, cx1, cy1) = bounds((1.0 / 3.0, 0.2, 2.0 / 3.0, 1.0));
    let (mut cdark, mut cn, mut csum) = (0u32, 0u32, 0f32);
    let (mut osum, mut on) = (0f32, 0u32);
    for y in 0..GH {
        for x in 0..GW {
            let v = g[y * GW + x] as f32;
            if x >= cx0 && x < cx1 && y >= cy0 && y < cy1 {
                cn += 1;
                if v < mean * 0.6 {
                    cdark += 1;
                    csum += v;
                }
            } else {
                osum += v;
                on += 1;
            }
        }
    }
    let dark_share = cdark as f32 / cn.max(1) as f32;
    let outer = osum / on.max(1) as f32;
    let dark_mean = if cdark > 0 { csum / cdark as f32 } else { outer };
    let silhouette = (((outer - dark_mean) / 90.0).clamp(0.0, 1.0) * ((dark_share - 0.08) / 0.32).clamp(0.0, 1.0) * ((outer - 70.0) / 80.0).clamp(0.0, 1.0)).clamp(0.0, 1.0);
    // Centred figure: centre-third pixels whose colour stands apart from the frame's border colour.
    let border = border_mean(rgb);
    let (fx0, fy0, fx1, fy1) = ((W as f32 / 3.0) as usize, (H as f32 * 0.2) as usize, (W as f32 * 2.0 / 3.0) as usize, H);
    let (mut fd, mut fnn) = (0u32, 0u32);
    for y in (fy0..fy1).step_by(2) {
        for x in (fx0..fx1).step_by(2) {
            let i = (y * W + x) * 3;
            let d = (rgb[i] as f32 - border[0]).abs() + (rgb[i + 1] as f32 - border[1]).abs() + (rgb[i + 2] as f32 - border[2]).abs();
            if d > 90.0 {
                fd += 1;
            }
            fnn += 1;
        }
    }
    let fs = fd as f32 / fnn.max(1) as f32;
    let figure = if fs < 0.06 { 0.0 } else if fs < 0.25 { (fs - 0.06) / 0.19 } else if fs < 0.65 { 1.0 } else { ((0.95 - fs) / 0.3).clamp(0.0, 1.0) };
    // Sky: a bright, smooth top third.
    let (mut sky_n, mut sky_t) = (0u32, 0u32);
    for y in 1..GH / 3 {
        for x in 1..GW - 1 {
            let v = g[y * GW + x];
            let gx = g[y * GW + x + 1] as i32 - g[y * GW + x - 1] as i32;
            let gy = g[(y + 1) * GW + x] as i32 - g[(y - 1) * GW + x] as i32;
            if v > 130 && gx.abs() + gy.abs() < 14 {
                sky_n += 1;
            }
            sky_t += 1;
        }
    }
    Look {
        brightness: mean / 255.0,
        contrast: (var.sqrt() / 80.0).clamp(0.0, 1.0),
        colourful: (colourful as f32).clamp(0.0, 1.5),
        hue,
        sharp,
        silhouette,
        figure,
        sky: sky_n as f32 / sky_t.max(1) as f32,
        white: mean > 235.0,
        black: mean < 14.0,
    }
}

fn border_mean(rgb: &[u8]) -> [f32; 3] {
    let mut s = [0f32; 3];
    let mut n = 0f32;
    for y in 0..H {
        for x in 0..W {
            if x < 16 || x >= W - 16 || y < 10 {
                let i = (y * W + x) * 3;
                s[0] += rgb[i] as f32;
                s[1] += rgb[i + 1] as f32;
                s[2] += rgb[i + 2] as f32;
                n += 1.0;
            }
        }
    }
    [s[0] / n, s[1] / n, s[2] / n]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(f: impl Fn(usize, usize) -> [u8; 3]) -> Vec<u8> {
        let mut v = vec![0u8; W * H * 3];
        for y in 0..H {
            for x in 0..W {
                let p = f(x, y);
                v[(y * W + x) * 3..(y * W + x) * 3 + 3].copy_from_slice(&p);
            }
        }
        v
    }
    /// A smooth textured pattern so motion can be measured.
    fn tex(x: i32, y: i32) -> u8 {
        let (x, y) = (x as f32, y as f32);
        (128.0 + 55.0 * (x / 9.0).sin() * (y / 7.0).cos() + 40.0 * ((x + 2.0 * y) / 23.0).sin()).clamp(0.0, 255.0) as u8
    }

    #[test]
    fn measures_a_pan_and_a_push() {
        let a = frame(|x, y| [tex(x as i32, y as i32); 3]);
        let b = frame(|x, y| [tex(x as i32 + 8, y as i32); 3]);
        let s = cam_step(&grey(&a), &grey(&b));
        assert!((s.dx.abs() - 4.0).abs() <= 1.0, "{s:?}");
        assert!(s.dy.abs() <= 1.0);
        assert!((s.zoom - 1.0).abs() < 0.015);
        // Push in: b is a 1.04× magnified copy of a.
        let c = frame(|x, y| {
            let (cx, cy) = (W as f32 / 2.0, H as f32 / 2.0);
            [tex(((x as f32 - cx) / 1.04 + cx) as i32, ((y as f32 - cy) / 1.04 + cy) as i32); 3]
        });
        let z = cam_step(&grey(&a), &grey(&c));
        assert!(z.zoom > 1.015, "{z:?}");
    }

    #[test]
    fn looks_silhouette_sky_colour() {
        // Dark figure on a bright sky-blue background.
        let f = frame(|x, y| if (130..190).contains(&x) && y > 50 { [12, 12, 16] } else { [150, 200, 245] });
        let l = look(&f, &grey(&f));
        assert!(l.silhouette > 0.5, "{l:?}");
        assert!(l.sky > 0.8);
        assert!(l.figure > 0.5);
        let grey_f = frame(|_, _| [128, 128, 128]);
        let g = look(&grey_f, &grey(&grey_f));
        assert_eq!(g.hue, -1.0);
        assert!(g.colourful < 0.05 && g.silhouette == 0.0 && g.figure == 0.0);
        let magenta = frame(|_, _| [220, 20, 200]);
        let m = look(&magenta, &grey(&magenta));
        assert!(m.hue > 290.0 && m.hue < 320.0, "{m:?}");
        assert!(look(&frame(|_, _| [250; 3]), &grey(&frame(|_, _| [250; 3]))).white);
    }
}
