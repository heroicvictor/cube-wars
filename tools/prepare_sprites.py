"""Turns the white-background source PNGs into trimmed, transparent sprites in sprites/."""
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCES = {
    "bace.png": "base.png",
    "barracks.png": "barracks.png",
    "block.png": "block.png",
    "doplomat.png": "diplomat.png",
    "fishing hut.png": "fishing_hut.png",
    "pig.png": "pig.png",
    "sword block.png": "sword_block.png",
    "tradeing post.png": "trading_post.png",
}
MAX_SIDE = 320
# nation colors (must match NATION_DEFS in js/config.js); red nations use the original sprite
TINT_COLORS = ["2f7bff", "f1c40f", "9b59b6", "e67e22", "1abc9c"]
TINTED = ["block.png", "sword_block.png", "diplomat.png"]


def is_bg(p):
    return p[0] > 235 and p[1] > 235 and p[2] > 235


def process(src, dst):
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    px = im.load()
    seen = bytearray(w * h)
    q = deque()
    for x in range(w):
        q.extend(((x, 0), (x, h - 1)))
    for y in range(h):
        q.extend(((0, y), (w - 1, y)))
    while q:
        x, y = q.popleft()
        i = y * w + x
        if seen[i] or not is_bg(px[x, y]):
            continue
        seen[i] = 1
        px[x, y] = (255, 255, 255, 0)
        if x > 0: q.append((x - 1, y))
        if x < w - 1: q.append((x + 1, y))
        if y > 0: q.append((x, y - 1))
        if y < h - 1: q.append((x, y + 1))
    im = im.crop(im.getchannel("A").getbbox())
    scale = min(1.0, MAX_SIDE / max(im.size))
    im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
    im.save(dst)
    print(f"{src.name} -> {dst.name} {im.size}")


def tint(src, dst, hexcolor):
    """Recolors the red body: each pixel is treated as red + white/grey + black and the red part is swapped."""
    target = tuple(int(hexcolor[i:i + 2], 16) for i in (0, 2, 4))
    im = Image.open(src).convert("RGBA")
    px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if a == 0 or abs(g - b) > 30 or r < g + 20:
                continue
            red = (r - (g + b) / 2) / 255
            grey = (g + b) / 2
            px[x, y] = tuple(min(255, round(red * t + grey)) for t in target) + (a,)
    im.save(dst)


if __name__ == "__main__":
    out = ROOT / "sprites"
    out.mkdir(exist_ok=True)
    for s, d in SOURCES.items():
        process(ROOT / s, out / d)
    (out / "tinted").mkdir(exist_ok=True)
    for name in TINTED:
        for c in TINT_COLORS:
            tint(out / name, out / "tinted" / f"{name[:-4]}_{c}.png", c)
