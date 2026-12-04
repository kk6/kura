# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow"]
# ///
"""アニメーションの再生（FR-801）の確認用に、2フレームの GIF と WebP と、静止画の GIF と WebP を作る。

使い方：uv run scripts/gen_animated.py <出力先>   （出力先は空のフォルダか、まだないフォルダ）

アニメーションは赤と青の2フレームを1秒ずつ繰り返す。2回のスクリーンショットで色が変われば再生している。
静止画は緑の1フレーム。
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = (240, 160)


def frame(color: str, label: str) -> Image.Image:
    img = Image.new("RGB", SIZE, color)
    ImageDraw.Draw(img).text((12, 12), label, fill="white")
    return img


def main(out: Path) -> None:
    if out.exists() and any(out.iterdir()):
        sys.exit(f"{out} は空ではありません")
    out.mkdir(parents=True, exist_ok=True)
    frames = [frame("#d03030", "1"), frame("#3050d0", "2")]
    for name in ("anim.gif", "anim.webp"):
        frames[0].save(
            out / name, save_all=True, append_images=frames[1:], duration=1000, loop=0
        )
    still = frame("#30a050", "still")
    still.save(out / "still.gif")
    still.save(out / "still.webp")
    for p in sorted(out.iterdir()):
        n = getattr(Image.open(p), "n_frames", 1)
        print(f"{p.name}: {n} フレーム")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
