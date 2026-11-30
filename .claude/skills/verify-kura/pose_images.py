import random
import sys
from pathlib import Path

from PIL import Image, ImageOps


def main() -> None:
    src, lib = Path(sys.argv[1]), Path(sys.argv[2])
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 40
    variants = int(sys.argv[4]) if len(sys.argv) > 4 else 0
    legs, flip, pair = lib / "脚", lib / "反転", lib / "組"
    for d in (legs, flip, pair):
        d.mkdir(parents=True, exist_ok=True)
    paths = sorted(src.glob("*.jpg"))[:count]
    for a, b in zip(paths[::2], paths[1::2]):
        with Image.open(a) as ia, Image.open(b) as ib:
            h = min(ia.height, ib.height)
            ia, ib = (im.resize((im.width * h // im.height, h)) for im in (ia, ib))
            out = Image.new("RGB", (ia.width + ib.width, h))
            out.paste(ia, (0, 0))
            out.paste(ib, (ia.width, 0))
            out.save(pair / f"pair-{a.stem}+{b.stem}.jpg", quality=90)
    for path in paths:
        with Image.open(path) as im:
            w, h = im.size
            im.crop((0, int(h * 0.6), w, h)).save(
                legs / f"legs-{path.name}", quality=90
            )
            ImageOps.mirror(im).save(flip / f"flip-{path.name}", quality=90)
    print(f"{legs}、{flip} に {len(paths)} 枚ずつ、{pair} に {len(paths) // 2} 枚")
    if variants:
        var = lib / "変形"
        var.mkdir(exist_ok=True)
        for path in paths:
            with Image.open(path) as im:
                im = im.convert("RGB")
                im.thumbnail((640, 640))
                w, h = im.size
                for i in range(variants):
                    r = random.Random(f"{path.name}:{i}")
                    box = (
                        int(w * r.uniform(0, 0.1)),
                        int(h * r.uniform(0, 0.1)),
                        int(w * r.uniform(0.9, 1)),
                        int(h * r.uniform(0.9, 1)),
                    )
                    im.crop(box).save(var / f"var{i:03}-{path.name}", quality=85)
        print(f"{var} に {len(paths) * variants} 枚")


if __name__ == "__main__":
    main()
