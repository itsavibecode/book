# Streamer AI Games

A list of AI-built games made by streamers and their viewers, at
https://bookhockeys.com/games/. The list lives in `games.json`, the pictures
in `img/`.

## Add a game

    python tools/add-game.py "Game name" https://link.example/ --creator "Name" --about "One or two sentences." --image screenshot.png

Add `--adult` when the game has adult content. Leave out `--creator` when it is
unknown. Commit and push to publish.

## Games people send in

The form posts to `games-worker` (its own local repo). Nothing shows up on the
page by itself. In that repo run `python tools/review.py pending`, open each
link, approve or reject it, then add the approved ones with the command above.

## Changelog

### v0.1.4 (2026-12-31)
- Took down Every Bank at Once because its temporary link stopped working. It can come
  back once GaryDavid has a new address.

### v0.1.3 (2026-12-31)
- Added Stream Fighter 2D by BlackAssDave, so the list has another streamer-made game.

### v0.1.2 (2026-12-27)
- Added Every Bank at Once by GaryDavid. Its link is a temporary Cloudflare tunnel,
  so it needs replacing in `games.json` whenever the game moves to a new address.

### v0.1.1 (2026-12-27)
- Added On Baby! and Empire X Slots, so BookHockeys' own games are on the list too.

### v0.1.0 (2026-12-27)
- First version, because streamers keep building AI games and there was no one
  place to find them. Starts with Kick Fights and Slap Nick White, and has a
  form for sending in more.
