# Pineapple Poker

[Play on GitHub Pages](https://alexten.github.io/pineapple/)

Two-player Pineapple Open-Face Chinese poker against a local computer opponent. The game has no server-side logic, account, analytics, or external runtime dependencies.

## Going offline

Open the game online and wait for **Offline ready** or the green cloud check. You can reopen it offline in that browser while the site data is retained. If the previous version is still showing, reload once more online. Open an installed home-screen copy online before relying on it offline.

The deck, unfinished moves, settings and scores are stored on the device. Clearing site data removes them. **Tab only** means the browser could not verify a complete cached copy. **Not saving** means the browser blocked saving progress.

## Playing

- Tap a row to place the selected card. Tap another card in your hand to select it first. Tap a highlighted placement to take it back.
- On a fresh deal, **Hint** previews a move using the Hard engine and only information available to you. Undo removes the entire suggestion. Nothing is final until you confirm.
- After the first five cards, place two of each three-card draw. The game shows the remaining discard and flags fouls between completed rows.
- Open the menu for the rules, four-color suits, faster turns and separate scores for Easy, Normal and Hard. After a player commits, changing difficulty applies to the next hand.
- **Score breakdown** compares each row, the scoop bonus and royalties.

## Local development

Serve this directory over localhost with any static file server. For example, run `python -m http.server 8000 --bind 127.0.0.1` and open [localhost](http://127.0.0.1:8000/). Use a clean browser profile and `?nosw` to skip offline registration while editing. Bump the version in both `sw.js` and `app.js` before publishing changed game files.

Generate a portable HTML file with `node tools/standalone.js`. It includes the engine, graphics and worker. Browser support for saving progress on local files varies. The file and the hosted game have separate storage.

## Checks

- `node tools/selfplay.js test` checks hand evaluation and scoring.
- `node tools/endgame-test.js` compares Hard's final-draw decision with exhaustive scoring.
- `node tools/browser-test.js` runs offline and standalone tests with Playwright available on the Node module path. It defaults to Chromium. Set `CHANNEL=msedge` for Edge or `BROWSER=webkit` for WebKit.
