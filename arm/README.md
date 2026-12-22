# What arm thing, homie?

A gallery of Ice Poseidon arm thing GIFs and ASCII art at
https://bookhockeys.com/arm/. Each GIF has a COPY button. Paste the link in
Discord and it plays there. The ASCII art has its own tab at
https://bookhockeys.com/arm/#ascii.

Visitors only browse and copy. The GIF list lives in `gifs.json` and hosted
GIF files live in `gifs/`. The ASCII art lives in `ascii.json`.

## Add a GIF

Run these from anywhere. Nothing goes live until you commit and push.

From a file on your PC:

    python tools/add-gif.py "C:\path\to\clip.gif" "Arm thing at the airport"

From a direct GIF link (it is downloaded and hosted here):

    python tools/add-gif.py https://example.com/clip.gif "Arm thing at the airport"

When a GIF cannot be hosted here, record the outside link instead:

    python tools/add-gif.py --link https://example.com/clip.gif "Arm thing at the airport"

The script prints the link people will copy. GIFs over 10 MB get a warning,
because Discord may not auto-play them.

## Tags (who is in the GIF)

Add `--tags` with names split by commas. Without it, the GIF is tagged
"Ice Poseidon".

    python tools/add-gif.py clip.gif "Arm thing duo" --tags "Ice Poseidon, Kimmie"

Change the tags on a GIF that is already in the list:

    python tools/add-gif.py --retag arm-thing-duo --tags "Kimmie"

If a name only differs by capital letters from one already in use, the
existing spelling is kept.

## See, remove

    python tools/add-gif.py --list
    python tools/add-gif.py --remove arm-thing-duo

`--remove` also deletes the hosted file.

## ASCII art

Save the art in a text file (UTF-8), then add it with the person's name:

    python tools/add-ascii.py "C:\path\to\art.txt" "Kimmie"

One person can have several pieces. The script prints the character count
and tells you when it is over Discord's 2,000 character limit.

    python tools/add-ascii.py --list
    python tools/add-ascii.py --rename kimmie "New Name"
    python tools/add-ascii.py --remove kimmie

On the page, each piece has three buttons:

- COPY FOR DISCORD copies the art as it is and keeps the line breaks.
- COPY FOR KICK CHAT puts it on one line with spaces between the rows, which
  is how Kick chat wants it.
- COPY AS CODE BLOCK is for Discord fixed-width type. It wraps the art in
  three backticks, so the spacing stays lined up.

## Icons and share card

`tools/make-assets.py` draws the favicons and `og-card.png`. It needs Pillow
and the Luckiest Guy TTF from Google Fonts (pass its path).

## Changelog

### v0.2.1 (2026-12-22)

- New COPY FOR KICK CHAT button. Kick chat wants the art on one line with spaces between the rows, and Discord wants real line breaks, so each now has its own button.

### v0.2.0 (2026-12-22)

- New ASCII ART tab. Each piece sits under the person's name with a COPY button, so it can be pasted straight into Discord.
- A second button copies it as a code block, which keeps the spacing lined up in Discord.

### v0.1.0 (2026-12-11)

- First version. A place to grab arm thing GIF links for Discord, so
  nobody has to dig through old messages to find one.
- Tag filter by who is in the GIF, so a Kimmie clip is easy to find.
