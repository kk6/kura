# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow"]
# ///
""".clip のライブラリ（FR-804）の確認用に、CLIP STUDIO PAINT の .clip と同じ構造の小さなダミーを作る。

使い方：uv run scripts/gen_clip.py <出力先>   （出力先は空のフォルダか、まだないフォルダ）

作るもの：
- 赤.clip：キャンバス 2000 × 3000、プレビューは赤
- 青.clip：キャンバス 3000 × 2000、プレビューは青
- 緑.png：.clip のライブラリでは取り込まれない画像

中身を変えた .clip を試すには、青.clip を赤.clip に上書きする。
構造は docs/requirements.md の5.8（先頭の CSFCHUNK、CHNKSQLi の SQLite、CanvasPreview と Canvas）。
"""

import io
import sqlite3
import struct
import sys
import tempfile
from pathlib import Path

from PIL import Image


def png(size: tuple[int, int], color: str) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


def database(canvas: tuple[int, int], preview: bytes) -> bytes:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "clip.sqlite"
        conn = sqlite3.connect(path)
        conn.executescript(
            """
            CREATE TABLE Canvas(_PW_ID INTEGER PRIMARY KEY, MainId INTEGER,
                                CanvasWidth REAL, CanvasHeight REAL, CanvasResolution REAL);
            CREATE TABLE CanvasPreview(_PW_ID INTEGER PRIMARY KEY, MainId INTEGER, CanvasId INTEGER,
                                       ImageType INTEGER, ImageWidth INTEGER, ImageHeight INTEGER,
                                       ImageData BLOB);
            """
        )
        conn.execute("INSERT INTO Canvas VALUES (1, 1, ?, ?, 350.0)", canvas)
        conn.execute(
            "INSERT INTO CanvasPreview VALUES (1, 1, 1, 1, 0, 0, ?)", (preview,)
        )
        conn.commit()
        conn.close()
        return path.read_bytes()


def chunk(kind: bytes, body: bytes) -> bytes:
    return b"CHNK" + kind + struct.pack(">Q", len(body)) + body


def clip(canvas: tuple[int, int], color: str) -> bytes:
    preview = png((canvas[0] // 4, canvas[1] // 4), color)
    chunks = b"".join(
        [
            chunk(b"Head", bytes(40)),
            chunk(b"Exta", bytes(100)),
            chunk(b"SQLi", database(canvas, preview)),
            chunk(b"Foot", b""),
        ]
    )
    return b"CSFCHUNK" + struct.pack(">QQ", 24 + len(chunks), 24) + chunks


def main(out: Path) -> None:
    if out.exists() and any(out.iterdir()):
        sys.exit(f"{out} は空ではありません")
    out.mkdir(parents=True, exist_ok=True)
    (out / "赤.clip").write_bytes(clip((2000, 3000), "red"))
    (out / "青.clip").write_bytes(clip((3000, 2000), "blue"))
    Image.new("RGB", (40, 40), "green").save(out / "緑.png")
    print(f"{out} に 赤.clip、青.clip、緑.png を作りました")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("使い方：uv run scripts/gen_clip.py <出力先>")
    main(Path(sys.argv[1]))
