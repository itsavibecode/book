# Sock Peek

A fan-made code checker for the McDonald's Home Alone mystery-box socks
(Kevin, Grimace, Hamburglar, Birdie) at https://bookhockeys.com/socks/.

Type the code printed on a sealed box and the page says which sock is
probably inside. It runs on one collector's list (u/kawika5000 on
r/McDonalds): the middle six characters of the code seem to match the sock.
Nothing is confirmed by McDonald's, and the page says so.

Everything is in `index.html`. No build step.

## How the lookup reads a code

- Upper-cases the input and drops anything that is not A-Z or 0-9.
- For matching only, O and 0 count as the same, and so do I and 1.
- 12 characters: uses characters 4 to 9. 6 characters: uses them as is.
  Any other length: looks for a known code inside what was typed.
- Under 6 characters it just says "Keep typing".

## Reports from visitors

The "Tell us what was inside" form sends the code, the sock and the
"I opened this box myself" tick to `socks-worker`
(`T:\ClaudeCodeRepo\socks-worker`, URL in the `REPORT_URL` const). Nothing a
visitor sends shows up on the page by itself. Reports wait in a queue until
someone reviews them:

    python T:\ClaudeCodeRepo\socks-worker\tools\review.py pending

That prints each reported code with how many different visitors named each
sock, and marks codes reported as more than one sock. Approve with
`review.py approve <code> <sock>` or reject with `review.py reject <code>`,
then add approved codes here by hand with the steps below.

The form also prompts from the result card: a "Report this code" button when
a code is not on the list, and a quieter "Opened it? Confirm what was
inside" link when it is. If the worker is down, the checker keeps working
and the form shows a friendly error.

`TURNSTILE_SITE_KEY` is empty, so the page makes no request to Cloudflare's
challenge host. See the socks-worker README to switch Turnstile on.

## Add a code

0. Start from `review.py pending`. Prefer codes that several different
   visitors reported as the same sock, ideally ones who opened the box
   themselves. Treat a code marked CONFLICT as unconfirmed.
1. Add one line to the `SOCKS` array near the top of the
   `<script id="sockLookup">` block in `index.html`:

       { code: 'ABC123', sock: 'Kevin', status: 'reported', openings: 1 },

   `status` is `confirmed`, `reported` or `unverified`. `openings` is the
   number of reported openings, or `null` if none was given.
2. Add the same code to that sock's list under "Every code on the list".
   The checker only reads the array, but search engines and people without
   JavaScript read the HTML list.
3. If the opening counts changed, update the tally table, the "35" in the
   text, and the rarest-sock FAQ answer.
4. Update that sock's FAQ answer, and the matching answer in the FAQPage
   JSON-LD in the `<head>`. The two must stay word for word the same.
5. Update the "List last updated" line above the code list (date, number of
   codes, number of reported openings).
6. Bump the version (the `VERSION` const, `<meta name="version">`, the
   `<title>` and the footer text) and add a changelog line below.
7. Mark the reports you used as approved with `review.py approve`, if you
   have not already.

## Icons and share card

`tools/make-assets.py` draws the favicons and `og-card.png` with Pillow:

    python -I tools/make-assets.py

It reads the font from `fonts/luckiest-guy.woff2`, so nothing else is needed.

## Changelog

### v0.2.0 (2026-12-12)

- Visitors can now report what was in their box. The list only grows when
  people who open boxes say what they found, and before this there was no
  way to tell us.
- Every report is read by a person before a code is added, and nothing is
  published automatically, so a prank cannot change the list.
- The form asks for the code and the sock only. No name, no email, no free
  text.
- Added a "List last updated" line so visitors can see how fresh the list
  is, and a FAQ entry on how to report a code.

### v0.1.0 (2026-12-12)

- First version. The socks come in sealed boxes, so you cannot see which
  one you got. A collector had already matched box codes to socks, and this
  puts that list behind a search box.
- Shows how sure each code is: confirmed by the collector, reported, or an
  unverified report.
- Says plainly that it is a fan theory and that the opening counts do not
  prove any sock is rarer.
