# NetHack Sokoban

The eight Sokoban levels from NetHack 5.0, playable in the browser with NetHack's own rules.

- Levels 1a to 4b, named as on NetHackWiki. The URL picks one: `#2a`, or `#2a-h`, `#2a-v`,
  `#2a-hv` for a mirrored level.
- NetHack 5.0 rules: no diagonal pushes, no diagonal squeezes between boulders or walls, and a
  boulder pushed onto a rolling-boulder trap rolls on until it plugs a hole or reaches a wall.
- A level is solved when every pit and hole is filled.
- ASCII, or the painted tiles nethack.app uses.
- Undo as often as you like. The counter shows how many times you did.

## Development

```sh
npm install
npm run dev
npm test
npm run build
```

`src/game/levels.json` is generated from a NetHack source checkout:

```sh
node scripts/extract-levels.ts path/to/NetHack
```

## Solver

`solver-rs/` is a Rust solver. It wrote the solutions in `src/game/solved/`, which the app shows
next to the wiki's. It needs a Rust toolchain, and `npm test` builds it.

```sh
# One level: seconds, megabytes of memory the search may hold, search phases
node scripts/solve.ts 3a pushes 600 8000 5,3,2,1.5,1
# Shorten the best saved solution from its end: seconds per ending, megabytes
node scripts/solve-endings.ts 4a pushes 120 8000
# Both of the above for every level and objective, two jobs at a time.
# Levels already proven optimal are skipped for pushes.
node scripts/solve-all.ts 600 6000 2
```

A phase is a search weight. Weights above 1 look for shorter solutions. Weight 1 raises the proven
lower bound, and a solution is proven optimal once the bound reaches its push count. Each run
starts from the saved solutions and bound, so results only improve.

The megabytes cover everything a search holds, and jobs at once multiply them. A script refuses to
start when its runs would bring the memory in use on the machine past three quarters.

`solve-endings.ts` takes the position 30 pushes before the end of the best saved solution and finds
the cheapest way to finish from there, then does the same from 60 pushes before the end, and so on.
When a search runs out of time, it goes on with a narrower one that keeps boulders on squares the
solution already uses.

## Deploying

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
In the repository settings, set Pages' source to GitHub Actions.

## License

This project uses the NetHack General Public License, like the NetHack levels and the
nethack.app tiles it contains. The solutions come from NetHackWiki and keep its CC BY-SA 3.0
license. See `LICENSE` and `public/NOTICE.txt`.
