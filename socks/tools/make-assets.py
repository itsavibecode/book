"""Draw the Sock Peek icons and share card with Pillow.

Usage:
    python -I make-assets.py

Reads the Luckiest Guy font from ../fonts/luckiest-guy.woff2 (Pillow
opens WOFF2 directly) and writes the PNGs into the socks/ folder.
Shapes and text only: a plain sock outline with a question mark.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PAPER = (0xFB, 0xF6, 0xEC)
INK = (0x1D, 0x1A, 0x17)
PINE = (0x1F, 0x5C, 0x3F)
RED = (0xB3, 0x12, 0x2B)
WHITE = (0xFF, 0xFF, 0xFF)

SOCKS_DIR = Path(__file__).resolve().parent.parent
FONT = SOCKS_DIR / "fonts" / "luckiest-guy.woff2"


def font_at(size):
    return ImageFont.truetype(str(FONT), int(size))


def fit_font(text, max_w, max_h, start=400):
    size = start
    while size > 6:
        f = font_at(size)
        l, t, r, b = f.getbbox(text)
        if r - l <= max_w and b - t <= max_h:
            return f
        size -= 2
    return font_at(6)


def draw_centered(d, cx, cy, text, f, fill):
    l, t, r, b = f.getbbox(text)
    d.text((cx - (l + r) / 2, cy - (t + b) / 2), text, font=f, fill=fill)


def draw_sock(d, x, y, s, outline=INK, fill=WHITE, cuff=RED, mark=True):
    """Sock in a box of width 1.0*s, height 1.0*s, top-left at (x, y).

    Leg runs down the left, foot points right. Drawn at large scale and
    shrunk by the caller, so the edges come out smooth.
    """
    w = max(2, int(s * 0.06))
    leg = (x + s * 0.18, y + s * 0.02, x + s * 0.58, y + s * 0.72)
    foot = (x + s * 0.18, y + s * 0.52, x + s * 0.96, y + s * 0.96)
    # Outline pass, then fill pass, so the leg and foot read as one shape.
    d.rounded_rectangle(leg, radius=s * 0.06, fill=outline)
    d.rounded_rectangle(foot, radius=s * 0.22, fill=outline)
    # Square heel corner where the foot meets the back of the leg.
    d.rectangle((foot[0], foot[1], foot[0] + s * 0.3, foot[1] + s * 0.3), fill=outline)
    inset = w
    d.rounded_rectangle((leg[0] + inset, leg[1] + inset, leg[2] - inset, leg[3]),
                        radius=s * 0.04, fill=fill)
    d.rounded_rectangle((foot[0] + inset, foot[1] + inset, foot[2] - inset, foot[3] - inset),
                        radius=s * 0.19, fill=fill)
    d.rectangle((foot[0] + inset, foot[1] + inset, foot[0] + s * 0.3, foot[1] + s * 0.3), fill=fill)
    # Cuff band across the top of the leg.
    d.rectangle((leg[0] + inset, leg[1] + inset, leg[2] - inset, y + s * 0.2), fill=cuff)
    if mark:
        qf = fit_font("?", s * 0.3, s * 0.36, start=int(s))
        draw_centered(d, x + s * 0.42, y + s * 0.47, "?", qf, outline)


def icon(size):
    big = size * 8
    img = Image.new("RGB", (big, big), PINE)
    d = ImageDraw.Draw(img)
    pad = big * 0.1
    draw_sock(d, pad, pad, big - pad * 2, mark=size >= 32)
    return img.resize((size, size), Image.LANCZOS)


def og_card():
    scale = 2
    w, h = 1200 * scale, 630 * scale
    img = Image.new("RGB", (w, h), PAPER)
    d = ImageDraw.Draw(img)
    # Pine panel on the left holding the sock.
    d.rectangle((0, 0, 470 * scale, h), fill=PINE)
    draw_sock(d, 70 * scale, 110 * scale, 330 * scale)

    x0 = 530 * scale
    max_w = 1200 * scale - x0 - 60 * scale
    title = fit_font("SOCK PEEK", max_w, 150 * scale, start=200 * scale)
    d.text((x0, 95 * scale), "SOCK PEEK", font=title, fill=INK)

    sub = font_at(40 * scale)
    lines = ["McDonald's Home Alone socks:", "type the code on the sealed box,", "see which sock is probably inside."]
    body_f = ImageFont.truetype("arial.ttf", 36 * scale) if _has_arial() else sub
    y = 285 * scale
    for line in lines:
        d.text((x0, y), line, font=body_f, fill=INK)
        y += 50 * scale

    # The package-code motif: three groups, the middle one boxed.
    mono = _mono(40 * scale)
    y = 460 * scale
    x = x0
    for i, grp in enumerate(("P6V", "7E1A46", "TZJ")):
        l, t, r, b = mono.getbbox(grp)
        bw = (r - l) + 36 * scale
        bh = 72 * scale
        if i == 1:
            d.rectangle((x, y, x + bw, y + bh), fill=WHITE, outline=INK, width=5 * scale)
        draw_centered(d, x + bw / 2, y + bh / 2, grp, mono, INK)
        x += bw + 14 * scale

    foot = font_at(26 * scale)
    d.text((x0, 565 * scale), "FAN-MADE. NOT AFFILIATED WITH MCDONALD'S.", font=foot, fill=INK)
    return img.resize((1200, 630), Image.LANCZOS)


def _has_arial():
    try:
        ImageFont.truetype("arial.ttf", 10)
        return True
    except OSError:
        return False


def _mono(size):
    for name in ("consolab.ttf", "consola.ttf", "DejaVuSansMono-Bold.ttf", "Menlo.ttc"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return font_at(size)


def main():
    if not FONT.is_file():
        print("Font file not found: %s" % FONT)
        return 2
    for size, name in ((16, "favicon-16.png"), (32, "favicon-32.png"),
                       (192, "favicon-192.png"), (180, "apple-touch-icon.png")):
        icon(size).save(SOCKS_DIR / name, optimize=True)
        print("wrote %s" % name)
    og_card().quantize(colors=64, method=Image.MEDIANCUT).save(SOCKS_DIR / "og-card.png", optimize=True)
    print("wrote og-card.png")
    return 0


if __name__ == "__main__":
    sys.exit(main())
