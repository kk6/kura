use image::RgbImage;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Swatch {
    pub color: String,
    pub share: f32,
}

const MAX_COLORS: usize = 8;
const MERGE_DISTANCE: i32 = 24;
const MIN_SHARE: f32 = 0.02;
const MAX_SAMPLES: u32 = 20_000;

type Pixel = [u8; 3];

fn widest_channel(pixels: &[Pixel]) -> (usize, u8) {
    (0..3)
        .map(|c| {
            let (lo, hi) = pixels.iter().fold((u8::MAX, u8::MIN), |(lo, hi), p| {
                (lo.min(p[c]), hi.max(p[c]))
            });
            (c, hi.saturating_sub(lo))
        })
        .max_by_key(|&(c, range)| (range, std::cmp::Reverse(c)))
        .unwrap_or((0, 0))
}

fn median_cut(mut pixels: Vec<Pixel>) -> Vec<Vec<Pixel>> {
    let mut boxes = vec![std::mem::take(&mut pixels)];
    while boxes.len() < MAX_COLORS {
        let Some((i, channel)) = boxes
            .iter()
            .enumerate()
            .map(|(i, b)| (i, widest_channel(b)))
            .filter(|&(_, (_, range))| range > 0)
            .max_by_key(|&(i, (_, range))| (range, std::cmp::Reverse(i)))
            .map(|(i, (channel, _))| (i, channel))
        else {
            break;
        };
        let mut b = boxes.swap_remove(i);
        b.sort_unstable_by_key(|p| (p[channel], *p));
        let upper = b.split_off(b.len() / 2);
        boxes.extend([b, upper]);
    }
    boxes
}

struct Cluster {
    sum: [u64; 3],
    count: u64,
}

impl Cluster {
    fn color(&self) -> Pixel {
        self.sum
            .map(|s| (s as f64 / self.count as f64).round() as u8)
    }

    fn near(&self, other: &Cluster) -> bool {
        let (a, b) = (self.color(), other.color());
        let d2: i32 = (0..3).map(|c| (a[c] as i32 - b[c] as i32).pow(2)).sum();
        d2 <= MERGE_DISTANCE * MERGE_DISTANCE
    }
}

pub fn extract(img: &RgbImage) -> Vec<Swatch> {
    let (w, h) = img.dimensions();
    let step = (1..)
        .find(|s| (w / s) * (h / s) <= MAX_SAMPLES)
        .unwrap_or(1);
    let pixels: Vec<Pixel> = (0..h)
        .step_by(step as usize)
        .flat_map(|y| (0..w).step_by(step as usize).map(move |x| (x, y)))
        .map(|(x, y)| img.get_pixel(x, y).0)
        .collect();
    let total = pixels.len() as f32;
    if pixels.is_empty() {
        return Vec::new();
    }
    let mut clusters: Vec<Cluster> = median_cut(pixels)
        .into_iter()
        .filter(|b| !b.is_empty())
        .map(|b| Cluster {
            sum: b.iter().fold([0u64; 3], |mut s, p| {
                (0..3).for_each(|c| s[c] += p[c] as u64);
                s
            }),
            count: b.len() as u64,
        })
        .collect();
    clusters.sort_by_key(|c| (std::cmp::Reverse(c.count), c.color()));

    let mut merged: Vec<Cluster> = Vec::new();
    for c in clusters {
        match merged.iter_mut().find(|m| m.near(&c)) {
            Some(m) => {
                (0..3).for_each(|i| m.sum[i] += c.sum[i]);
                m.count += c.count;
            }
            None => merged.push(c),
        }
    }
    merged.sort_by_key(|c| (std::cmp::Reverse(c.count), c.color()));

    merged
        .iter()
        .map(|c| (c.color(), c.count as f32 / total))
        .filter(|&(_, share)| share >= MIN_SHARE)
        .map(|([r, g, b], share)| Swatch {
            color: format!("#{r:02x}{g:02x}{b:02x}"),
            share,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    fn rgb(hex: &str) -> [u8; 3] {
        let v = u32::from_str_radix(&hex[1..], 16).unwrap();
        [(v >> 16) as u8, (v >> 8) as u8, v as u8]
    }

    fn near(hex: &str, want: [u8; 3]) -> bool {
        rgb(hex)
            .iter()
            .zip(want)
            .all(|(&a, b)| (a as i32 - b as i32).abs() <= 8)
    }

    fn stripes(colors: &[[u8; 3]], w: u32, h: u32) -> RgbImage {
        RgbImage::from_fn(w, h, |x, _| {
            Rgb(colors[(x * colors.len() as u32 / w) as usize])
        })
    }

    #[test]
    fn 一色の画像はその色だけを割合1で出す() {
        let out = extract(&stripes(&[[30, 120, 200]], 40, 30));
        assert_eq!(out.len(), 1);
        assert!(near(&out[0].color, [30, 120, 200]), "{out:?}");
        assert!((out[0].share - 1.0).abs() < 1e-6);
    }

    #[test]
    fn 二色の画像は二色を割合の多い順に出す() {
        let img = RgbImage::from_fn(100, 10, |x, _| {
            Rgb(if x < 70 { [220, 20, 20] } else { [20, 20, 220] })
        });
        let out = extract(&img);
        assert_eq!(out.len(), 2, "{out:?}");
        assert!(near(&out[0].color, [220, 20, 20]));
        assert!((out[0].share - 0.7).abs() < 0.01);
        assert!(near(&out[1].color, [20, 20, 220]));
        assert!((out[1].share - 0.3).abs() < 0.01);
    }

    #[test]
    fn 色の多い画像は8色までを割合の多い順に出す() {
        let colors: Vec<[u8; 3]> = (0..16u8)
            .map(|i| [i * 16, 255 - i * 16, (i % 4) * 80])
            .collect();
        let out = extract(&stripes(&colors, 160, 20));
        assert_eq!(out.len(), 8, "{out:?}");
        assert!(out.windows(2).all(|w| w[0].share >= w[1].share));
        let total: f32 = out.iter().map(|s| s.share).sum();
        assert!(total <= 1.0 + 1e-6);
    }

    #[test]
    fn 白地に黒い線の画像は白と黒を出し中間の灰色を数えない() {
        let img = RgbImage::from_fn(200, 200, |x, y| {
            let d = (x as i32 - y as i32).abs();
            Rgb(match d {
                0..=2 => [0, 0, 0],
                3 => [128, 128, 128],
                4 => [200, 200, 200],
                _ => [255, 255, 255],
            })
        });
        let out = extract(&img);
        assert!(out.len() <= 3, "{out:?}");
        assert!(near(&out[0].color, [255, 255, 255]), "{out:?}");
        assert!(out.iter().any(|s| near(&s.color, [0, 0, 0])), "{out:?}");
    }

    #[test]
    fn 近い色は一つにまとめる() {
        let img = stripes(&[[200, 40, 40], [204, 44, 42], [40, 40, 200]], 90, 10);
        let out = extract(&img);
        assert_eq!(out.len(), 2, "{out:?}");
        assert!((out[0].share - 2.0 / 3.0).abs() < 0.02, "{out:?}");
    }
}
