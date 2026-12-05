# /// script
# requires-python = ">=3.12"
# ///
"""動画のライブラリ（FR-807）の確認用に、小さな見本の動画を ffmpeg で作る。

使い方：uv run scripts/gen_video.py <出力先>   （出力先は空のフォルダか、まだないフォルダ）

作るもの（AV1 のほかは 64 × 48、音なし）：
- 黒で始まる.mp4：H.264。最初の1秒は黒、その後の1秒は赤。サムネイルは赤になる
- 縦.mov：H.264。左半分が赤、右半分が青の絵を、回転の情報で縦向き（48 × 64）に見せる
- 短い.mp4：H.264。0.5秒の青。1秒より短いので、サムネイルは先頭のコマになる
- vp9.mp4：VP9。AVFoundation がコマを取り出せないので、取り込むとエラーになる
- av1.mp4：AV1（128 × 96）。最初の1秒は黒、その後の1秒は赤。AVFoundation はキーフレームでない
  1秒目をちょうど取り出せず、近いキーフレーム（先頭）なら取り出せる

src-tauri/src/testdata/video/ の見本は、このスクリプトで作った。
"""

import subprocess
import sys
from pathlib import Path

SIZE = "64x48"


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


def lavfi(source: str) -> list[str]:
    return ["-f", "lavfi", "-i", source]


def color(name: str, seconds: float) -> list[str]:
    return lavfi(f"color={name}:size={SIZE}:rate=10:duration={seconds}")


def h264(*args: str) -> list[str]:
    return [*args, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "30"]


def main(out: Path) -> None:
    if out.exists() and any(out.iterdir()):
        sys.exit(f"{out} は空ではありません")
    out.mkdir(parents=True, exist_ok=True)
    ffmpeg(
        *color("black", 1),
        *color("red", 1),
        *h264("-filter_complex", "[0][1]concat=n=2:v=1"),
        str(out / "黒で始まる.mp4"),
    )
    flat = out / "横.mov"
    ffmpeg(
        *color("red", 1),
        *color("blue", 1),
        *h264(
            "-filter_complex", "[0]crop=32:48:0:0[l];[1]crop=32:48:32:0[r];[l][r]hstack"
        ),
        str(flat),
    )
    ffmpeg(
        "-display_rotation", "90", "-i", str(flat), "-c", "copy", str(out / "縦.mov")
    )
    flat.unlink()
    ffmpeg(*color("blue", 0.5), *h264(), str(out / "短い.mp4"))
    ffmpeg(*color("green", 1), "-c:v", "libvpx-vp9", str(out / "vp9.mp4"))
    av1 = "size=128x96:rate=10:duration=1"
    ffmpeg(
        *lavfi(f"color=black:{av1}"),
        *lavfi(f"color=red:{av1}"),
        "-filter_complex",
        "[0][1]concat=n=2:v=1",
        "-c:v",
        "libsvtav1",
        "-g",
        "30",
        str(out / "av1.mp4"),
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
