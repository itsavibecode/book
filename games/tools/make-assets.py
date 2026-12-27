"""Draw the icons and share card. Usage: python tools/make-assets.py"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

GREEN, INK, WHITE, YELLOW = "#39ff14", "#0a0a0a", "#ffffff", "#ffe82e"
ROOT = Path(__file__).resolve().parent.parent


def dpad(d, cx, cy, size):
    arm = size * 0.17
    half = size / 2
    d.rectangle((cx - half, cy - arm, cx + half, cy + arm), fill=INK)
    d.rectangle((cx - arm, cy - half, cx + arm, cy + half), fill=INK)
    r = size * 0.09
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=YELLOW)


def main():
    font = str(ROOT / "fonts" / "luckiest-guy.woff2")
    big = Image.new("RGB", (1024, 1024), GREEN)
    dpad(ImageDraw.Draw(big), 512, 512, 800)
    for size, name in ((16, "favicon-16"), (32, "favicon-32"), (180, "apple-touch-icon"),
                       (192, "favicon-192"), (512, "favicon-512")):
        big.resize((size, size), Image.LANCZOS).save(ROOT / (name + ".png"), optimize=True)

    img = Image.new("RGB", (1200, 630), GREEN)
    d = ImageDraw.Draw(img)
    d.rectangle((88, 88, 1128, 558), fill=INK)
    d.rectangle((70, 70, 1110, 540), fill=WHITE, outline=INK, width=10)
    dpad(d, 270, 305, 280)
    f = ImageFont.truetype(font, 112)
    d.text((460, 130), "STREAMER", font=f, fill=INK)
    d.text((460, 245), "AI GAMES", font=f, fill=INK)
    d.rectangle((468, 398, 1048, 482), fill=INK)
    d.rectangle((460, 390, 1040, 474), fill=YELLOW, outline=INK, width=6)
    d.text((750, 435), "BOOKHOCKEYS.COM/GAMES", font=ImageFont.truetype(font, 40), fill=INK, anchor="mm")
    img.save(ROOT / "og-card.png", optimize=True)


main()
