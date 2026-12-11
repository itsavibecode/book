"""Build the Arm Thing icons and share card with Pillow.

Usage:
    python -I make-assets.py <path-to-LuckiestGuy.ttf>

The TTF is not committed. Download it once from Google Fonts
(Luckiest Guy, Apache 2.0) into a scratch folder and pass its path.
Output files land in the arm/ folder next to this tools/ folder.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

GREEN = (0x39, 0xFF, 0x14)
INK = (0x0A, 0x0A, 0x0A)
WHITE = (0xFF, 0xFF, 0xFF)
YELLOW = (0xFF, 0xE8, 0x2E)

ARM_DIR = Path(__file__).resolve().parent.parent


def fit_font(font_path, text, max_w, max_h, start=600):
    size = start
    while size > 6:
        font = ImageFont.truetype(str(font_path), size)
        l, t, r, b = font.getbbox(text)
        if r - l <= max_w and b - t <= max_h:
            return font
        size -= 2
    return ImageFont.truetype(str(font_path), 6)


def draw_centered(draw, cx, cy, text, font, fill):
    l, t, r, b = font.getbbox(text)
    draw.text((cx - (l + r) / 2, cy - (t + b) / 2), text, font=font, fill=fill)


def icon(font_path, size):
    img = Image.new("RGB", (size, size), GREEN)
    d = ImageDraw.Draw(img)
    if size < 64:
        # Two words are unreadable at 16/32 px, so the tiny icons carry the A.
        font = fit_font(font_path, "A", size * 0.78, size * 0.78, start=size)
        draw_centered(d, size / 2, size / 2 + size * 0.03, "A", font, INK)
        return img
    pad = size * 0.12
    line_h = (size - pad * 2) / 2
    font = fit_font(font_path, "THING", size - pad * 2, line_h * 0.86, start=size)
    draw_centered(d, size / 2, pad + line_h * 0.55, "ARM", font, INK)
    draw_centered(d, size / 2, pad + line_h * 1.5, "THING", font, INK)
    return img


def og_card(font_path):
    w, h = 1200, 630
    img = Image.new("RGB", (w, h), GREEN)
    d = ImageDraw.Draw(img)
    # White card with thick black border and a hard offset shadow, like the page tiles.
    x0, y0, x1, y1 = 90, 80, 1090, 520
    d.rectangle((x0 + 18, y0 + 18, x1 + 18, y1 + 18), fill=INK)
    d.rectangle((x0, y0, x1, y1), fill=WHITE, outline=INK, width=10)
    title = fit_font(font_path, "THE ARM THING", x1 - x0 - 120, 170, start=220)
    draw_centered(d, (x0 + x1) / 2, y0 + 150, "THE ARM THING", title, INK)
    sub = fit_font(font_path, "ICE POSEIDON GIFS FOR DISCORD", x1 - x0 - 160, 60, start=80)
    draw_centered(d, (x0 + x1) / 2, y0 + 285, "ICE POSEIDON GIFS FOR DISCORD", sub, INK)
    # Yellow COPY-button style strip with the address.
    url = "BOOKHOCKEYS.COM/ARM"
    uf = ImageFont.truetype(str(font_path), 44)
    l, t, r, b = uf.getbbox(url)
    bw, bh = (r - l) + 70, 84
    bx0 = (x0 + x1) / 2 - bw / 2
    by0 = y0 + 340
    d.rectangle((bx0 + 8, by0 + 8, bx0 + bw + 8, by0 + bh + 8), fill=INK)
    d.rectangle((bx0, by0, bx0 + bw, by0 + bh), fill=YELLOW, outline=INK, width=6)
    draw_centered(d, bx0 + bw / 2, by0 + bh / 2 + 2, url, uf, INK)
    return img


def main():
    if len(sys.argv) != 2:
        print("Usage: python -I make-assets.py <path-to-LuckiestGuy.ttf>")
        return 2
    font_path = Path(sys.argv[1])
    if not font_path.is_file():
        print("Font file not found: %s" % font_path)
        return 2
    for size, name in ((16, "favicon-16.png"), (32, "favicon-32.png"),
                       (192, "favicon-192.png"), (512, "favicon-512.png"),
                       (180, "apple-touch-icon.png")):
        icon(font_path, size).save(ARM_DIR / name, optimize=True)
        print("wrote %s" % name)
    og_card(font_path).save(ARM_DIR / "og-card.png", optimize=True)
    print("wrote og-card.png")
    return 0


if __name__ == "__main__":
    sys.exit(main())
