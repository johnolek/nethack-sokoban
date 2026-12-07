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

## Deploying

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
In the repository settings, set Pages' source to GitHub Actions.

## License

This project uses the NetHack General Public License, like the NetHack levels and the
nethack.app tiles it contains. The solutions come from NetHackWiki and keep its CC BY-SA 3.0
license. See `LICENSE` and `public/NOTICE.txt`.
