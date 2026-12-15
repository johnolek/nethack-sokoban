<script lang="ts">
  import { Tween } from "svelte/motion";
  import { fade } from "svelte/transition";
  import tilesUrl from "../assets/painted-tiles.png";
  import type { GameState } from "../game/engine";
  import { groundGlyph, objectGlyph, type Glyph } from "../game/glyph";
  import { levelHeight, levelWidth, type Level } from "../game/level";
  import { flipX, flipY, type Flip } from "../game/orientation";
  import type { Drawing, Role, Sex } from "../game/storage";
  import { swipeAlong, type Point, type Swipe } from "../game/swipe";
  import { glyphTile, TILE_COUNT, tilePosition } from "../game/tiles";

  interface Props {
    level: Level;
    gameState: GameState;
    flip: Flip;
    drawing: Drawing;
    /** Picks the hero's tile, with sex */
    role: Role;
    sex: Sex;
    /** Unflipped coordinates of the square tapped */
    ontap: (x: number, y: number) => void;
    /** What a lifted finger asked for. A direction is as seen on screen. */
    onswipe: (swipe: Swipe) => void;
    /** Set by the board: what lifting the finger now would ask for */
    pendingSwipe?: Swipe | null;
    /** Draws squares large enough to tap and follows the hero when the level does not fit */
    zoom: boolean;
    /** Set by the board: the level only fits with squares too small to tap */
    canZoom?: boolean;
    /** An unflipped square to outline, such as the boulder a hint names */
    highlight?: number | null;
    /** Unflipped squares a boulder will move through, to outline at the ends and join with an arrow */
    pushPath?: number[];
    /** Draws the push path in green */
    pathFillsTrap?: boolean;
    /** Letters to draw on boulders, by unflipped square */
    letters?: Map<number, string> | null;
    /** Draws a line along a swiping finger's path */
    showSwipeTrail?: boolean;
    /** An unflipped square to outline: where a pending swipe would step */
    swipeTarget?: number | null;
  }

  let { level, gameState, flip, drawing, role, sex, ontap, onswipe, pendingSwipe = $bindable(null), zoom, canZoom = $bindable(false), highlight = null, pushPath = [], pathFillsTrap = false, letters = null, showSwipeTrail = false, swipeTarget = null }: Props = $props();


  const ASCII: Record<Glyph, { symbol: string; color: string }> = {
    stone: { symbol: " ", color: "gray" },
    verticalWall: { symbol: "|", color: "gray" },
    horizontalWall: { symbol: "-", color: "gray" },
    floor: { symbol: ".", color: "gray" },
    verticalDoor: { symbol: "+", color: "brown" },
    horizontalDoor: { symbol: "+", color: "brown" },
    verticalOpenDoor: { symbol: "-", color: "brown" },
    horizontalOpenDoor: { symbol: "|", color: "brown" },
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
  const MAX_TILE_PX = 48;
  const MIN_TILE_PX = 24;
  const MIN_ASCII_CELL_WIDTH_PX = 15;
  const CAMERA_MS = 150;
  const TRAIL_FADE_MS = 300;
  const MAX_ASCII_CELL_WIDTH_PX = 26;

  interface Square {
    x: number;
    y: number;
    ground: Glyph;
    object: Glyph | null;
  }

  let columns = $derived(levelWidth(level));
  let rows = $derived(levelHeight(level));
  let cellAspect = $derived(drawing === "ascii" ? ASCII_CELL_ASPECT : 1);
  let maxCellWidthPx = $derived(drawing === "ascii" ? MAX_ASCII_CELL_WIDTH_PX : MAX_TILE_PX);
  let minCellWidthPx = $derived(drawing === "ascii" ? MIN_ASCII_CELL_WIDTH_PX : MIN_TILE_PX);

  let areaWidth = $state(0);
  let areaHeight = $state(0);
  // Whole pixels, so tile edges leave no seams
  let fitCellWidth = $derived(
    Math.max(1, Math.floor(Math.min(areaWidth / columns, (areaHeight / rows) * cellAspect, maxCellWidthPx))),
  );
  let zoomed = $derived(zoom && fitCellWidth < minCellWidthPx);
  let cellWidth = $derived(zoomed ? minCellWidthPx : fitCellWidth);
  let boardWidth = $derived(columns * cellWidth);
  let cellHeight = $derived(cellWidth / cellAspect);
  let boardHeight = $derived(rows * cellHeight);
  let reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const camera = new Tween({ x: 0, y: 0 });

  $effect(() => {
    canZoom = fitCellWidth < minCellWidthPx;
  });

  $effect(() => {
    camera.set(cameraOffset(), { duration: reducedMotion ? 0 : CAMERA_MS });
  });

  /** Centers a board that fits; otherwise centers the hero, without scrolling past an edge */
  function cameraOffset(): { x: number; y: number } {
    const heroIndex = squares.findIndex((square) => square.object === "hero");
    const heroColumn = heroIndex % columns;
    const heroRow = Math.floor(heroIndex / columns);
    return {
      x: axisOffset(areaWidth, boardWidth, (heroColumn + 0.5) * cellWidth),
      y: axisOffset(areaHeight, boardHeight, (heroRow + 0.5) * cellHeight),
    };
  }

  function axisOffset(area: number, board: number, hero: number): number {
    if (board <= area) return (area - board) / 2;
    return Math.min(0, Math.max(area - board, area / 2 - hero));
  }

  let squares: Square[] = $derived(screenSquares(level, gameState, flip));

  function screenSquares(level: Level, gameState: GameState, flip: Flip): Square[] {
    const result: Square[] = [];
    for (let screenY = 0; screenY < levelHeight(level); screenY++) {
      for (let screenX = 0; screenX < levelWidth(level); screenX++) {
        const x = flipX(level, flip, screenX);
        const y = flipY(level, flip, screenY);
        result.push({ x, y, ground: groundGlyph(level, gameState, x, y), object: objectGlyph(level, gameState, x, y) });
      }
    }
    return result;
  }


  function tileBackground(square: Square): string {
    if (square.ground === "stone") return "";
    const layers = [square.object, square.ground].filter((glyph): glyph is Glyph => glyph !== null);
    const images = layers.map(() => `url(${tilesUrl})`).join(", ");
    const positions = layers.map((glyph) => tilePosition(glyphTile(glyph, role, sex))).join(", ");
    return `background-image: ${images}; background-position: ${positions}`;
  }

  function asciiOf(square: Square) {
    return ASCII[square.object ?? square.ground];
  }

  let arrow = $derived(pushArrow(pushPath));

  /** A line from the boulder's edge along its path, and a head centered on the last square */
  function pushArrow(path: number[]): { line: string; head: string } | null {
    if (path.length < 2) return null;
    const centers = path.map(squareCenter);
    const tipSquare = centers[centers.length - 1];
    const towardTip = unitStep(centers[centers.length - 2], tipSquare);
    const headLength = Math.min(cellWidth, cellHeight) / 2;
    const tip = offset(tipSquare, towardTip, headLength / 2);
    const base = offset(tipSquare, towardTip, -headLength / 2);
    const across = { x: -towardTip.y, y: towardTip.x };
    const start = edgeToward(centers[0], centers[1]);
    const line = [start, ...centers.slice(1, -1), base];
    const head = [tip, offset(base, across, headLength * 0.6), offset(base, across, -headLength * 0.6)];
    return { line: pointList(line), head: pointList(head) };
  }

  function squareCenter(cell: number): Point {
    const screenX = flipX(level, flip, cell % columns);
    const screenY = flipY(level, flip, Math.floor(cell / columns));
    return { x: (screenX + 0.5) * cellWidth, y: (screenY + 0.5) * cellHeight };
  }

  function unitStep(from: Point, to: Point): Point {
    return { x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) };
  }

  function offset(point: Point, direction: Point, distance: number): Point {
    return { x: point.x + direction.x * distance, y: point.y + direction.y * distance };
  }

  function edgeToward(center: Point, next: Point): Point {
    const direction = unitStep(center, next);
    return { x: center.x + (direction.x * cellWidth) / 2, y: center.y + (direction.y * cellHeight) / 2 };
  }

  function pointList(points: Point[]): string {
    return points.map((point) => `${point.x},${point.y}`).join(" ");
  }

  function isPathEnd(square: Square): boolean {
    const cell = square.y * columns + square.x;
    return cell === pushPath[0] || cell === pushPath[pushPath.length - 1];
  }

  function letterOn(square: Square): string | null {
    if (square.object !== "boulder" || !letters) return null;
    return letters.get(square.y * columns + square.x) ?? null;
  }

  function handleClick(event: MouseEvent): void {
    const square = (event.target as HTMLElement).closest<HTMLElement>("[data-x]");
    if (square) ontap(Number(square.dataset.x), Number(square.dataset.y));
  }

  let boardArea: HTMLDivElement;
  let swiping = false;
  /** The finger's path, measured from the board area's corner. The fading trail still draws it after the lift. */
  let swipePath: Point[] = $state.raw([]);
  let trailShown = $state(false);
  let trailPoints = $derived(swipePath.map((point) => `${point.x},${point.y}`).join(" "));

  function startSwipe(event: PointerEvent): void {
    // A mouse drag stays a click
    // A second finger makes it a pinch
    swiping = event.pointerType !== "mouse" && event.isPrimary;
    pendingSwipe = null;
    trailShown = swiping && showSwipeTrail;
    if (swiping) swipePath = [areaPoint(event)];
  }

  function trackSwipe(event: PointerEvent): void {
    if (!swiping || !event.isPrimary) return;
    swipePath = [...swipePath, areaPoint(event)];
    pendingSwipe = swipeAlong(swipePath);
  }

  function finishSwipe(): void {
    const swipe = pendingSwipe;
    cancelSwipe();
    if (swipe) onswipe(swipe);
  }

  function cancelSwipe(): void {
    swiping = false;
    pendingSwipe = null;
    trailShown = false;
  }

  function areaPoint(event: PointerEvent): Point {
    const area = boardArea.getBoundingClientRect();
    return { x: event.clientX - area.left, y: event.clientY - area.top };
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="board-area"
  bind:this={boardArea}
  bind:clientWidth={areaWidth}
  bind:clientHeight={areaHeight}
  onpointerdown={startSwipe}
  onpointermove={trackSwipe}
  onpointerup={finishSwipe}
  onpointercancel={cancelSwipe}
>
  <!-- The window handles keys. Clicks here are only a pointer shortcut. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <div
    class="board {drawing}"
    class:fills-trap={pathFillsTrap}
    role="application"
    aria-label="Sokoban level {level.id}"
    style:--columns={columns}
    style:--rows={rows}
    style:--cell-aspect={cellAspect}
    style:--cell-width="{cellWidth}px"
    style:--tile-count={TILE_COUNT}
    style:transform="translate({camera.current.x}px, {camera.current.y}px)"
    onclick={handleClick}
  >
    {#each squares as square (`${square.x},${square.y}`)}
      {#if drawing === "ascii"}
        {@const ascii = asciiOf(square)}
        {@const letter = letterOn(square)}
        <span
          class="square {letter ? 'lettered' : ascii.color}"
          class:highlighted={square.y * columns + square.x === highlight}
          class:path-end={isPathEnd(square)}
          class:swipe-target={square.y * columns + square.x === swipeTarget}
          data-x={square.x}
          data-y={square.y}>{letter ?? ascii.symbol}</span
        >
      {:else}
        <span
          class="square"
          class:highlighted={square.y * columns + square.x === highlight}
          class:path-end={isPathEnd(square)}
          class:swipe-target={square.y * columns + square.x === swipeTarget}
          data-x={square.x}
          data-y={square.y}
          style={tileBackground(square)}
        >
          {#if letterOn(square)}
            <span class="tile-letter">{letterOn(square)}</span>
          {/if}
        </span>
      {/if}
    {/each}
    {#if arrow}
      <svg class="push-arrow" aria-hidden="true">
        <polyline points={arrow.line} />
        <polygon points={arrow.head} />
      </svg>
    {/if}
  </div>
  {#if trailShown}
    <svg class="trail" aria-hidden="true" out:fade={{ duration: reducedMotion ? 0 : TRAIL_FADE_MS }}>
      <polyline class="trail-edge" points={trailPoints} />
      <polyline points={trailPoints} />
    </svg>
  {/if}
</div>

<style>
  .board-area {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
    /* The browser would take a swipe for a scroll and stop reporting the finger */
    touch-action: none;
  }

  .board {
    position: absolute;
    top: 0;
    left: 0;
    display: grid;
    grid-template-columns: repeat(var(--columns), var(--cell-width));
    grid-template-rows: repeat(var(--rows), calc(var(--cell-width) / var(--cell-aspect)));
    background: #000;
    user-select: none;
    -webkit-user-select: none;
    cursor: pointer;
  }

  .trail {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .trail polyline {
    fill: none;
    stroke: #f4d35e;
    stroke-width: 5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* A dark edge keeps the line visible over the light page around the board */
  .trail .trail-edge {
    stroke: rgb(0 0 0 / 0.6);
    stroke-width: 8;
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

  .lettered {
    color: #f4d35e;
    font-weight: bold;
  }

  .tile-letter {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: calc(var(--cell-width) * 0.55);
    font-weight: 800;
    color: #fff;
    text-shadow:
      0 0 2px #000,
      0 0 3px #000;
    pointer-events: none;
  }

  .path-end {
    outline: 2px solid var(--push);
    outline-offset: -2px;
  }

  .fills-trap .path-end {
    outline-color: var(--success);
  }

  .push-arrow {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    color: var(--push);
  }

  .fills-trap .push-arrow {
    color: var(--success);
  }

  .push-arrow polyline {
    fill: none;
    stroke: currentColor;
    stroke-width: calc(var(--cell-width) * 0.12);
    stroke-linejoin: round;
  }

  .push-arrow polygon {
    fill: currentColor;
  }

  .highlighted {
    outline: 2px solid var(--push);
    outline-offset: -2px;
  }

  /* White stands apart from the hint's orange when both mark one square */
  .swipe-target {
    outline: 2px solid #fff;
    outline-offset: -2px;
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
