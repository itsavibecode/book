"""Add a game to games.json. Needs Pillow for the picture.

    python tools/add-game.py "Kick Fights" https://kickfights.github.io/ ^
        --creator "Nick White" --about "One or two sentences." --image shot.png
    (add --adult when the game has adult content)

The picture is cropped to 16:9 and saved in img/. Commit and push to publish.
"""
import argparse
import datetime
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("title")
    p.add_argument("url")
    p.add_argument("--creator", default="")
    p.add_argument("--about", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--adult", action="store_true")
    a = p.parse_args()

    if not a.url.startswith("https://"):
        sys.exit("The link must start with https://")
    slug = re.sub(r"[^a-z0-9]+", "-", a.title.lower()).strip("-")
    path = ROOT / "games.json"
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"games": []}
    if not slug or any(g["id"] == slug or g["url"] == a.url for g in data["games"]):
        sys.exit("That game is already listed, or the title has no letters.")

    (ROOT / "img").mkdir(exist_ok=True)
    with Image.open(a.image) as im:
        ImageOps.fit(im.convert("RGB"), (1200, 675)).save(ROOT / "img" / (slug + ".webp"), quality=82, method=6)
    data["games"].append({
        "id": slug, "title": a.title, "url": a.url, "creator": a.creator, "about": a.about,
        "img": "img/%s.webp" % slug, "adult": a.adult, "added": datetime.date.today().isoformat(),
    })
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print("Added %s" % a.title)


if __name__ == "__main__":
    main()
