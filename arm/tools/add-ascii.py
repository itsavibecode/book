"""Add, list, rename or remove ASCII art in the Arm Thing gallery (arm/ascii.json).

Usage:
    python add-ascii.py <text-file> "Person Name"
    python add-ascii.py --rename <id> "New Name"
    python add-ascii.py --remove <id>
    python add-ascii.py --list

The text file must be saved as UTF-8. Leading spaces and blank lines inside
the art are kept. Nothing is live until you push. Standard library only.
"""
import argparse
import datetime
import json
import os
import re
import sys
import tempfile
from pathlib import Path

ARM_DIR = Path(__file__).resolve().parent.parent
DATA_FILE = ARM_DIR / "ascii.json"

DISCORD_LIMIT = 2000
FENCE_CHARS = 8  # three backticks and a newline on each side


def say(msg=""):
    """Print ASCII only, whatever the name or path holds."""
    print(str(msg).encode("ascii", "replace").decode("ascii"))


def fail(msg):
    say("Error: " + msg)
    sys.exit(1)


def load():
    if not DATA_FILE.exists():
        return {"ascii": []}
    with open(DATA_FILE, encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict) or not isinstance(data.get("ascii"), list):
        fail("ascii.json does not look like {\"ascii\": [...]}. Fix it by hand first.")
    return data


def save(data):
    fd, tmp = tempfile.mkstemp(dir=str(ARM_DIR), suffix=".json.tmp")
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, DATA_FILE)


def slugify(name):
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s or "ascii"


def unique_slug(base, data):
    taken = {a.get("id") for a in data["ascii"]}
    slug, n = base, 2
    while slug in taken:
        slug = "%s-%d" % (base, n)
        n += 1
    return slug


def clean_name(raw):
    name = re.sub(r"\s+", " ", raw).strip()
    if not name:
        fail("The name is empty.")
    return name


def read_art(path):
    try:
        text = path.read_bytes().decode("utf-8-sig")
    except UnicodeDecodeError:
        fail("That file is not UTF-8. Save it again with the UTF-8 encoding.")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.rstrip(" \t") for line in text.split("\n")]
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    if not lines:
        fail("That file has no art in it.")
    return "\n".join(lines)


def discord_length(art):
    """Length in UTF-16 units, the same count the page shows."""
    return len(art.encode("utf-16-le", "surrogatepass")) // 2


def print_length(art):
    n = discord_length(art)
    say("Characters: %d" % n)
    if n > DISCORD_LIMIT:
        say("Note: over Discord's %d character limit without Nitro." % DISCORD_LIMIT)
    elif n + FENCE_CHARS > DISCORD_LIMIT:
        say("Note: the code block version is over Discord's %d character limit." % DISCORD_LIMIT)
    if "```" in art:
        say("Note: this art contains three backticks in a row, which will end the code block early.")


def find(data, art_id):
    for i, a in enumerate(data["ascii"]):
        if a.get("id") == art_id:
            return i, a
    fail("No ASCII art with id \"%s\". Run --list to see the ids." % art_id)


def cmd_add(source, raw_name):
    name = clean_name(raw_name)
    path = Path(source).expanduser()
    if not path.is_file():
        fail("File not found: %s" % source)
    art = read_art(path)
    data = load()
    slug = unique_slug(slugify(name), data)
    data["ascii"].insert(0, {
        "id": slug,
        "name": name,
        "art": art,
        "added": datetime.date.today().isoformat(),
    })
    save(data)
    say("Added ASCII art for \"%s\" (id: %s)" % (name, slug))
    print_length(art)
    say("It goes live after you commit and push the arm folder.")


def cmd_rename(art_id, raw_name):
    name = clean_name(raw_name)
    data = load()
    _, a = find(data, art_id)
    a["name"] = name
    save(data)
    say("Name for %s: %s (the id stays the same)" % (art_id, name))
    say("Push to make the change live.")


def cmd_remove(art_id):
    data = load()
    i, _ = find(data, art_id)
    del data["ascii"][i]
    save(data)
    say("Removed %s. Push to make the change live." % art_id)


def cmd_list():
    data = load()
    if not data["ascii"]:
        say("No ASCII art yet.")
        return
    for a in data["ascii"]:
        art = str(a.get("art") or "")
        lines = art.split("\n")
        say("%s | %s | %d lines x %d wide | %d characters"
            % (a.get("id"), a.get("name"), len(lines), max(len(x) for x in lines), discord_length(art)))
    say("%d total" % len(data["ascii"]))


def main():
    p = argparse.ArgumentParser(description="Manage the Arm Thing ASCII art list.")
    p.add_argument("args", nargs="*", help="<text-file> \"Person Name\"")
    p.add_argument("--rename", nargs=2, metavar=("ID", "NAME"), help="change the name shown above an entry")
    p.add_argument("--remove", metavar="ID", help="remove an entry")
    p.add_argument("--list", action="store_true", help="print id, name and size of every entry")
    a = p.parse_args()

    if a.list:
        cmd_list()
    elif a.remove:
        cmd_remove(a.remove)
    elif a.rename:
        cmd_rename(a.rename[0], a.rename[1])
    elif len(a.args) == 2:
        cmd_add(a.args[0], a.args[1])
    else:
        p.print_help()
        sys.exit(2)


if __name__ == "__main__":
    main()
