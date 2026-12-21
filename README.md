# Chess Coach

A personal chess coach that runs in the browser. It syncs your games from the chess.com Published-Data API,
analyses them locally with Stockfish (WebAssembly), and builds training from your own mistakes.

- `src/lib/chesscom.ts`: game sync (serial requests, first sync walks back until `maxGames`, later syncs fetch the last two months)
- `src/lib/analysis.ts`: per-move evaluation, win-chance drops (inaccuracy 5%, mistake 10%, blunder 15%), accuracy, moments
- `src/lib/tactics.ts`: theme detection (forks, pins and skewers, hanging pieces, free material, mates, back-rank, checks)
- `src/lib/openings.ts`: repertoire tree and drill lines from your own games
- `src/lib/srs.ts`: spaced repetition (3, 7, 21, 60 days; missed comes back tomorrow)
- `src/lib/plan.ts`: Today's plan and training queues
- Data is stored in IndexedDB (Dexie) in the browser.

## Develop

```
npm install
npm run dev
```

## Build

```
npm run build   # outputs dist/, serve it with any static server, e.g. python3 -m http.server 8765
```

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`, which installs the
dependencies, builds the app and publishes `dist/` to GitHub Pages. The live
site is at `https://<your-username>.github.io/chess-coach/`.

The usual way to make a change:

```
git switch -c my-change      # work on a branch
# edit, then check it builds
npm run build
git commit -am "Describe the change"
git push -u origin my-change # open a pull request on GitHub, then merge it
```

Merging the pull request into `main` deploys the new version.
