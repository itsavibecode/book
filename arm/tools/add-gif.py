"""Add, tag, list or remove GIFs in the Arm Thing gallery (arm/gifs.json).

Usage:
    python add-gif.py <local-file.gif> "Title" [--tags "Ice Poseidon, Kimmie"]
    python add-gif.py <https-url.gif> "Title" [--tags "..."]
    python add-gif.py --link <https-url.gif> "Title" [--tags "..."]
    python add-gif.py --retag <id> --tags "Kimmie, Ice Poseidon"
    python add-gif.py --remove <id>
    python add-gif.py --list

Hosted files go in arm/gifs/<slug>.gif. Nothing is live until you push.
Standard library only. Pillow is used for width/height when installed;
otherwise the GIF header is read directly.
"""
import argparse
import datetime
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.request
from pathlib import Path

ARM_DIR = Path(__file__).resolve().parent.parent
GIFS_DIR = ARM_DIR / "gifs"
DATA_FILE = ARM_DIR / "gifs.json"
PUBLIC_BASE = "https://bookhockeys.com/arm/"
DEFAULT_TAGS = ["Ice Poseidon"]

MAX_DOWNLOAD = 50 * 1024 * 1024
WARN_SIZE = 10 * 1024 * 1024
TIMEOUT = 30
USER_AGENT = "Mozilla/5.0 (compatible; gif-fetch/1.0)"


def say(msg=""):
    """Print ASCII only, whatever the title or tag text holds."""
    print(str(msg).encode("ascii", "replace").decode("ascii"))


def fail(msg):
    say("Error: " + msg)
    sys.exit(1)


def load():
    if not DATA_FILE.exists():
        return {"gifs": []}
    with open(DATA_FILE, encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict) or not isinstance(data.get("gifs"), list):
        fail("gifs.json does not look like {\"gifs\": [...]}. Fix it by hand first.")
    return data


def save(data):
    fd, tmp = tempfile.mkstemp(dir=str(ARM_DIR), suffix=".json.tmp")
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, DATA_FILE)


def slugify(title):
    s = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return s or "gif"


def unique_slug(base, data):
    taken = {g.get("id") for g in data["gifs"]}
    slug, n = base, 2
    while slug in taken or (GIFS_DIR / (slug + ".gif")).exists():
        slug = "%s-%d" % (base, n)
        n += 1
    return slug


def is_gif(head):
    return head[:6] in (b"GIF87a", b"GIF89a")


def gif_size(path):
    try:
        from PIL import Image  # optional
        with Image.open(path) as im:
            return im.size
    except Exception:
        pass
    with open(path, "rb") as f:
        head = f.read(10)
    if len(head) < 10 or not is_gif(head):
        return None
    return (int.from_bytes(head[6:8], "little"), int.from_bytes(head[8:10], "little"))


def check_https(url):
    if not url.lower().startswith("https://"):
        fail("Only https:// links are accepted.")


def download(url, dest):
    check_https(url)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            length = resp.headers.get("Content-Length")
            if length and length.isdigit() and int(length) > MAX_DOWNLOAD:
                fail("That file is over 50 MB. Not downloading it.")
            total = 0
            first = True
            with open(dest, "wb") as out:
                while True:
                    chunk = resp.read(64 * 1024)
                    if not chunk:
                        break
                    if first:
                        if not is_gif(chunk):
                            out.close()
                            dest.unlink()
                            fail("That link is not a GIF file (it does not start with GIF87a/GIF89a). "
                                 "Try the direct .gif link, or use --link to record it as is.")
                        first = False
                    total += len(chunk)
                    if total > MAX_DOWNLOAD:
                        out.close()
                        dest.unlink()
                        fail("That file is over 50 MB. Stopped the download.")
                    out.write(chunk)
            if first:
                dest.unlink()
                fail("The download was empty.")
    except SystemExit:
        raise
    except Exception as e:
        if dest.exists():
            dest.unlink()
        fail("Could not download it: %s" % e)


def known_tags(data):
    """Map lowercased tag -> first spelling seen in gifs.json."""
    seen = {}
    for g in data["gifs"]:
        for t in g.get("tags") or []:
            if isinstance(t, str) and t.strip():
                seen.setdefault(t.strip().lower(), t.strip())
    return seen


def parse_tags(raw, data):
    if raw is None:
        raw_list = list(DEFAULT_TAGS)
    else:
        raw_list = [t.strip() for t in raw.split(",")]
    existing = known_tags(data)
    out, keys = [], set()
    for t in raw_list:
        t = re.sub(r"\s+", " ", t).strip()
        if not t:
            continue
        key = t.lower()
        if key in keys:
            continue
        keys.add(key)
        if key in existing and existing[key] != t:
            say("Note: using the existing spelling \"%s\" for \"%s\"." % (existing[key], t))
        out.append(existing.get(key, t))
    return out


def public_url(src):
    return src if src.startswith("http") else PUBLIC_BASE + src


def find(data, gif_id):
    for i, g in enumerate(data["gifs"]):
        if g.get("id") == gif_id:
            return i, g
    fail("No GIF with id \"%s\". Run --list to see the ids." % gif_id)


def cmd_add(source, title, tags_raw, link_only):
    title = title.strip()
    if not title:
        fail("The title is empty.")
    data = load()
    tags = parse_tags(tags_raw, data)
    slug = unique_slug(slugify(title), data)
    item = {"id": slug, "title": title}

    if link_only:
        check_https(source)
        item["src"] = source
    else:
        GIFS_DIR.mkdir(parents=True, exist_ok=True)
        dest = GIFS_DIR / (slug + ".gif")
        if re.match(r"^https?://", source, re.I):
            say("Downloading...")
            download(source, dest)
        else:
            src_path = Path(source).expanduser()
            if not src_path.is_file():
                fail("File not found: %s" % source)
            with open(src_path, "rb") as f:
                if not is_gif(f.read(6)):
                    fail("That file is not a GIF (it does not start with GIF87a/GIF89a).")
            shutil.copyfile(src_path, dest)
        item["src"] = "gifs/%s.gif" % slug
        size = dest.stat().st_size
        if size > WARN_SIZE:
            say("Warning: this GIF is %.1f MB. GIFs over 10 MB may not auto-play in Discord."
                % (size / 1024 / 1024))
        dims = gif_size(dest)
        if dims:
            item["w"], item["h"] = dims

    item["added"] = datetime.date.today().isoformat()
    item["tags"] = tags
    data["gifs"].insert(0, item)
    save(data)
    say("Added \"%s\" (id: %s)" % (title, slug))
    say("Tags: %s" % (", ".join(tags) if tags else "(none)"))
    say("Public link: %s" % public_url(item["src"]))
    if not link_only:
        say("It goes live after you commit and push the arm folder.")
    else:
        say("The gallery entry goes live after you commit and push gifs.json.")


def cmd_retag(gif_id, tags_raw):
    if tags_raw is None:
        fail("Give the new tags with --tags \"Name, Name\".")
    data = load()
    _, g = find(data, gif_id)
    g["tags"] = parse_tags(tags_raw, data)
    save(data)
    say("Tags for %s: %s" % (gif_id, ", ".join(g["tags"]) if g["tags"] else "(none)"))
    say("Push to make the change live.")


def cmd_remove(gif_id):
    data = load()
    i, g = find(data, gif_id)
    src = g.get("src", "")
    del data["gifs"][i]
    save(data)
    if src.startswith("gifs/"):
        path = (ARM_DIR / src).resolve()
        if path.parent == GIFS_DIR.resolve() and path.exists():
            path.unlink()
            say("Deleted file %s" % src)
    say("Removed %s. Push to make the change live." % gif_id)


def cmd_list():
    data = load()
    if not data["gifs"]:
        say("No GIFs yet.")
        return
    for g in data["gifs"]:
        say("%s | %s | %s" % (g.get("id"), g.get("title"), ", ".join(g.get("tags") or []) or "(no tags)"))
    say("%d GIFs" % len(data["gifs"]))


def main():
    p = argparse.ArgumentParser(description="Manage the Arm Thing GIF list.")
    p.add_argument("args", nargs="*", help="<file-or-url> \"Title\"")
    p.add_argument("--link", metavar="URL", help="record an external https GIF link without downloading")
    p.add_argument("--remove", metavar="ID", help="remove an entry and its hosted file")
    p.add_argument("--retag", metavar="ID", help="replace the tags of an entry (use with --tags)")
    p.add_argument("--tags", metavar="LIST", help="comma-separated names, e.g. \"Ice Poseidon, Kimmie\"")
    p.add_argument("--list", action="store_true", help="print id, title and tags of every entry")
    a = p.parse_args()

    if a.list:
        cmd_list()
    elif a.remove:
        cmd_remove(a.remove)
    elif a.retag:
        cmd_retag(a.retag, a.tags)
    elif a.link:
        if len(a.args) != 1:
            fail("Usage: add-gif.py --link <https-url> \"Title\"")
        cmd_add(a.link, a.args[0], a.tags, link_only=True)
    elif len(a.args) == 2:
        cmd_add(a.args[0], a.args[1], a.tags, link_only=False)
    else:
        p.print_help()
        sys.exit(2)


if __name__ == "__main__":
    main()
