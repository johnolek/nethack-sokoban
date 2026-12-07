<script lang="ts">
  import tilesUrl from "../assets/painted-tiles.png";
  import { directionFor, type Direction, type GameState } from "../game/engine";
  import { groundGlyph, objectGlyph, type Glyph } from "../game/glyph";
  import { levelHeight, levelWidth, type Level } from "../game/level";
  import { flipX, flipY, type Flip } from "../game/orientation";
  import type { Drawing } from "../game/storage";

  interface Props {
    level: Level;
    state: GameState;
    flip: Flip;
    drawing: Drawing;
    /** Unflipped coordinates of the square tapped */
    ontap: (x: number, y: number) => void;
    /** The direction swiped, as seen on screen */
    onswipe: (direction: Direction) => void;
    maxTilePx?: number;
    maxAsciiCellPx?: number;
  }

  let { level, state, flip, drawing, ontap, onswipe, maxTilePx = 48, maxAsciiCellPx = 26 }: Props = $props();

  // The order of the squares in painted-tiles.png
  const TILE_ORDER: Glyph[] = [
    "floor",
    "verticalWall",
    "horizontalWall",
    "verticalDoor",
    "horizontalDoor",
    "upStairs",
    "downStairs",
    "boulder",
    "rollingBoulderTrap",
    "pit",
    "hole",
    "hero",
  ];

  const ASCII: Record<Glyph, { symbol: string; color: string }> = {
    stone: { symbol: " ", color: "gray" },
    verticalWall: { symbol: "|", color: "gray" },
    horizontalWall: { symbol: "-", color: "gray" },
    floor: { symbol: ".", color: "gray" },
    verticalDoor: { symbol: "+", color: "brown" },
    horizontalDoor: { symbol: "+", color: "brown" },
    upStairs: { symbol: "<", color: "gray" },
    downStairs: { symbol: ">", color: "gray" },
    pit: { symbol: "^", color: "black" },
    hole: { symbol: "^", color: "brown" },
    rollingBoulderTrap: { symbol: "^", color: "gray" },
    boulder: { symbol: "0", color: "gray" },
    hero: { symbol: "@", color: "white" },
  };

  // Terminal character cells are about 0.6 as wide as they are tall
  const ASCII_CELL_ASPECT = 0.6;
  const SWIPE_MIN_PX = 24;

  interface Square {
    x: number;
    y: number;
    ground: Glyph;
    object: Glyph | null;
  }

  let columns = $derived(levelWidth(level));
  let rows = $derived(levelHeight(level));
  let cellAspect = $derived(drawing === "ascii" ? ASCII_CELL_ASPECT : 1);
  let maxCellWidthPx = $derived(drawing === "ascii" ? maxAsciiCellPx : maxTilePx);

  let squares: Square[] = $derived(screenSquares(level, state, flip));

  function screenSquares(level: Level, state: GameState, flip: Flip): Square[] {
    const result: Square[] = [];
    for (let screenY = 0; screenY < levelHeight(level); screenY++) {
      for (let screenX = 0; screenX < levelWidth(level); screenX++) {
        const x = flipX(level, flip, screenX);
        const y = flipY(level, flip, screenY);
        result.push({ x, y, ground: groundGlyph(level, state, x, y), object: objectGlyph(level, state, x, y) });
      }
    }
    return result;
  }

  function tilePosition(glyph: Glyph): string {
    const index = TILE_ORDER.indexOf(glyph);
    return `${(index / (TILE_ORDER.length - 1)) * 100}% 0`;
  }

  function tileBackground(square: Square): string {
    if (square.ground === "stone") return "";
    const layers = [square.object, square.ground].filter((glyph): glyph is Glyph => glyph !== null);
    const images = layers.map(() => `url(${tilesUrl})`).join(", ");
    const positions = layers.map(tilePosition).join(", ");
    return `background-image: ${images}; background-position: ${positions}`;
  }

  function asciiOf(square: Square) {
    return ASCII[square.object ?? square.ground];
  }

  let pointerStart: { x: number; y: number } | null = null;

  function handlePointerDown(event: PointerEvent): void {
    pointerStart = { x: event.clientX, y: event.clientY };
  }

  function handlePointerUp(event: PointerEvent): void {
    if (!pointerStart) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    pointerStart = null;
    if (Math.hypot(dx, dy) >= SWIPE_MIN_PX) {
      onswipe(swipeDirection(dx, dy));
      return;
    }
    const square = (event.target as HTMLElement).closest<HTMLElement>("[data-x]");
    if (square) ontap(Number(square.dataset.x), Number(square.dataset.y));
  }

  /** The nearest of the eight directions to the swipe's angle */
  function swipeDirection(dx: number, dy: number): Direction {
    const octant = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    const stepX = Math.round(Math.cos((octant * Math.PI) / 4));
    const stepY = Math.round(Math.sin((octant * Math.PI) / 4));
    return directionFor(stepX, stepY)!;
  }
</script>

<div class="board-area">
  <div
    class="board {drawing}"
    role="application"
    aria-label="Sokoban level {level.id}"
    style:--columns={columns}
    style:--rows={rows}
    style:--cell-aspect={cellAspect}
    style:--max-cell-width="{maxCellWidthPx}px"
    style:--tile-count={TILE_ORDER.length}
    onpointerdown={handlePointerDown}
    onpointerup={handlePointerUp}
    onpointercancel={() => (pointerStart = null)}
  >
    {#each squares as square (`${square.x},${square.y}`)}
      {#if drawing === "ascii"}
        {@const ascii = asciiOf(square)}
        <span class="square {ascii.color}" data-x={square.x} data-y={square.y}>{ascii.symbol}</span>
      {:else}
        <span class="square" data-x={square.x} data-y={square.y} style={tileBackground(square)}></span>
      {/if}
    {/each}
  </div>
</div>

<style>
  .board-area {
    flex: 1;
    min-height: 0;
    container-type: size;
    display: grid;
    place-items: center;
  }

  .board {
    /* Whole-pixel squares leave no seams between tiles */
    --cell-width: round(
      down,
      min(100cqw / var(--columns), 100cqh / var(--rows) * var(--cell-aspect), var(--max-cell-width)),
      1px
    );
    display: grid;
    grid-template-columns: repeat(var(--columns), var(--cell-width));
    grid-template-rows: repeat(var(--rows), calc(var(--cell-width) / var(--cell-aspect)));
    background: #000;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    cursor: pointer;
  }

  .square {
    display: block;
    min-width: 0;
    min-height: 0;
  }

  .board:not(.ascii) .square {
    background-size: calc(var(--tile-count) * 100%) 100%;
    background-repeat: no-repeat;
    image-rendering: auto;
  }

  .ascii .square {
    font-family: "DejaVu Sans Mono", Menlo, Consolas, monospace;
    font-size: calc(var(--cell-width) / var(--cell-aspect));
    line-height: 1;
    display: grid;
    place-items: center;
    overflow: hidden;
  }

  .gray {
    color: #b8b8b8;
  }

  .brown {
    color: #c88a2c;
  }

  .black {
    color: #5c6ad1;
  }

  .white {
    color: #fff;
    font-weight: bold;
  }
</style>
