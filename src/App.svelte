<script lang="ts">
  import { IconArrowBackUp, IconFlipHorizontal, IconFlipVertical, IconRefresh } from "@tabler/icons-svelte-runes";
  import { Tween } from "svelte/motion";
  import { fade } from "svelte/transition";
  import Board from "./components/Board.svelte";
  import DirectionPad from "./components/DirectionPad.svelte";
  import { Attempt, type AttemptEvent } from "./game/attempt.svelte";
  import { boulderCount, DIRECTIONS, hasBoulder, step, type Direction, type GameState } from "./game/engine";
  import { cellIndex, countOpenTraps, LEVELS, type Level } from "./game/level";
  import { levelDirection, parseRoute, routeHash, type Flip } from "./game/orientation";
  import { loadDrawing, saveDrawing, type Drawing } from "./game/storage";

  const RESTART_CONFIRM_MS = 3000;
  const FADE_MS = 150;
  const WALK_STEP_MS = 45;

  const KEY_DIRECTIONS: Record<string, Direction> = {
    ArrowLeft: "h",
    ArrowDown: "j",
    ArrowUp: "k",
    ArrowRight: "l",
    h: "h",
    j: "j",
    k: "k",
    l: "l",
    y: "y",
    u: "u",
    b: "b",
    n: "n",
    Home: "y",
    PageUp: "u",
    End: "b",
    PageDown: "n",
  };

  // Numpad keys by position, whatever Num Lock says
  const NUMPAD_DIRECTIONS: Record<string, Direction> = {
    Numpad1: "b",
    Numpad2: "j",
    Numpad3: "n",
    Numpad4: "h",
    Numpad6: "l",
    Numpad7: "y",
    Numpad8: "k",
    Numpad9: "u",
  };

  let route = $state.raw(parseRoute(location.hash));
  let level = $derived(route.level);
  let flip = $derived(route.flip);
  let attempt = $derived(new Attempt(level));
  let drawing: Drawing = $state(loadDrawing());
  let confirmingRestart = $state(false);

  let openTraps = $derived(countOpenTraps(attempt.current.traps));
  let boulders = $derived(boulderCount(attempt.current));
  let message = $derived(messageFor(attempt.lastEvent));
  let pushDirections = $derived(
    DIRECTIONS.filter((direction) => {
      const result = step(level, attempt.current, levelDirection(flip, direction));
      return result.event.type === "pushed";
    }),
  );
  let nextLevel = $derived(LEVELS[LEVELS.indexOf(level) + 1]);
  let reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let fadeMs = reducedMotion ? 0 : FADE_MS;

  // Steps along the last tap-to-travel walk, counted in squares
  const walkProgress = new Tween(0);
  let shownState = $derived(walkingState(attempt, walkProgress.current));

  $effect(() => {
    const walk = attempt.walk;
    if (!walk) return;
    const squares = walk.length - 1;
    walkProgress.set(0, { duration: 0 });
    walkProgress.set(squares, { duration: reducedMotion ? 0 : squares * WALK_STEP_MS });
  });

  /** The hero partway along the last walk, until the walk has played out */
  function walkingState(attempt: Attempt, progress: number): GameState {
    const walk = attempt.walk;
    if (!walk) return attempt.current;
    const square = Math.floor(progress);
    if (square >= walk.length - 1) return attempt.current;
    return { ...attempt.current, player: walk[square] };
  }

  function messageFor(event: AttemptEvent | null): string | null {
    if (!event) return null;
    if (event.type === "unreachable") return "You can't get there without pushing a boulder.";
    if (event.type === "blocked") return blockedMessage(event.reason, event.trap);
    if (event.type === "openedDoor") return "The door opens.";
    if (event.type !== "pushed") return null;
    const sentences: string[] = [];
    if (event.rolled) sentences.push("The boulder suddenly rolls away from you!");
    if (event.brokeDoor) sentences.push("The boulder crashes through a door.");
    if (event.filled === "pit") sentences.push("The boulder fills a pit.");
    if (event.filled === "hole") {
      sentences.push(event.rolled ? "The boulder plugs a hole." : "The boulder falls into and plugs a hole in the floor!");
    }
    if (event.heroStayed) sentences.push("You try to move the boulder, but in vain.");
    return sentences.join(" ") || null;
  }

  function blockedMessage(reason: string, trap: string | undefined): string | null {
    if (reason === "squeeze") return "You cannot pass that way.";
    if (reason === "boulderStuck") return "You try to move the boulder, but in vain.";
    if (reason === "diagonalPush") return "The boulder won't roll diagonally on this floor.";
    if (reason === "diagonalIntoDoorway") return "You can't move diagonally into an intact doorway.";
    if (reason === "diagonalOutOfDoorway") return "You can't move diagonally out of an intact doorway.";
    if (reason === "trap") return trap === "pit" ? "There is a pit in the way." : "There is a hole in the way.";
    return null;
  }

  function showRoute(nextLevel: Level, nextFlip: Flip): void {
    location.hash = routeHash({ level: nextLevel, flip: nextFlip });
  }

  function moveOnScreen(direction: Direction): void {
    attempt.move(levelDirection(flip, direction));
  }

  /** A tap walks to the square and never pushes */
  function tapSquare(x: number, y: number): void {
    const target = cellIndex(level, x, y);
    if (hasBoulder(attempt.current, target)) return;
    attempt.travel(target);
  }

  function chooseDrawing(choice: Drawing): void {
    drawing = choice;
    saveDrawing(choice);
  }

  function restart(): void {
    if (!confirmingRestart) {
      confirmingRestart = true;
      setTimeout(() => (confirmingRestart = false), RESTART_CONFIRM_MS);
      return;
    }
    confirmingRestart = false;
    attempt.restart();
  }

  function handleKeydown(event: KeyboardEvent): void {
    const undoChord = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z";
    if (undoChord || (!event.ctrlKey && !event.metaKey && (event.key === "Backspace" || event.key === "z"))) {
      event.preventDefault();
      attempt.undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const direction = NUMPAD_DIRECTIONS[event.code] ?? KEY_DIRECTIONS[event.key];
    if (!direction) return;
    event.preventDefault();
    moveOnScreen(direction);
  }
</script>

<svelte:window onkeydown={handleKeydown} onhashchange={() => (route = parseRoute(location.hash))} />

<main class="app">
  <header class="top">
    <h1>NetHack Sokoban</h1>
    <nav class="levels" aria-label="Levels">
      {#each LEVELS as choice (choice.id)}
        <a
          href={routeHash({ level: choice, flip })}
          class:current={choice === level}
          aria-current={choice === level ? "page" : undefined}>{choice.id}</a
        >
      {/each}
    </nav>
  </header>

  <div class="toolbar">
    <div class="group" role="group" aria-label="Orientation">
      <button
        type="button"
        aria-pressed={flip.horizontal}
        onclick={() => showRoute(level, { ...flip, horizontal: !flip.horizontal })}
      >
        <IconFlipHorizontal size={18} /> Flip H
      </button>
      <button
        type="button"
        aria-pressed={flip.vertical}
        onclick={() => showRoute(level, { ...flip, vertical: !flip.vertical })}
      >
        <IconFlipVertical size={18} /> Flip V
      </button>
    </div>
    <div class="group" role="group" aria-label="Drawing">
      <button type="button" aria-pressed={drawing === "tiles"} onclick={() => chooseDrawing("tiles")}>Tiles</button>
      <button type="button" aria-pressed={drawing === "ascii"} onclick={() => chooseDrawing("ascii")}>ASCII</button>
    </div>
  </div>

  <dl class="counts">
    <div><dt>Moves</dt><dd>{attempt.current.moves}</dd></div>
    <div><dt>Pushes</dt><dd>{attempt.current.pushes}</dd></div>
    <div class:used={attempt.undos > 0}><dt>Undos</dt><dd>{attempt.undos}</dd></div>
    <div><dt>Holes left</dt><dd>{openTraps}</dd></div>
    <div><dt>Spare boulders</dt><dd>{boulders - openTraps}</dd></div>
  </dl>

  <div class="message" aria-live="polite">
    {#if attempt.solved}
      <p class="solved" in:fade={{ duration: fadeMs }}>
        Solved with {attempt.undos} {attempt.undos === 1 ? "undo" : "undos"}.
        {#if nextLevel}
          <a href={routeHash({ level: nextLevel, flip })}>Play {nextLevel.id}</a>
        {/if}
      </p>
    {:else if message}
      {#key attempt.lastEvent}
        <p in:fade={{ duration: fadeMs }}>{message}</p>
      {/key}
    {/if}
  </div>

  <div class="play">
    <Board {level} state={shownState} {flip} {drawing} ontap={tapSquare} />
  </div>

  <div class="controls">
    <div class="actions">
      <button type="button" class="action" disabled={!attempt.canUndo} onclick={() => attempt.undo()}>
        <IconArrowBackUp size={20} /> Undo
      </button>
      <button type="button" class="action" class:confirming={confirmingRestart} onclick={restart}>
        <IconRefresh size={20} />
        {confirmingRestart ? "Tap again to restart" : "Restart"}
      </button>
    </div>
    <div class="pad">
      <DirectionPad onmove={moveOnScreen} {pushDirections} />
    </div>
  </div>

  <footer>
    <p class="keys">
      Move with the arrow keys, hjklyubn or the numpad. Tap a square to walk there. Undo with Backspace or z.
    </p>
    <p>
      Levels from NetHack 5.0. Painted tiles by Kevin Tam. Both under the
      <a href="license.txt">NetHack General Public License</a>.
    </p>
  </footer>
</main>

<style>
  .app {
    height: 100dvh;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: max(0.75rem, env(safe-area-inset-top)) max(0.75rem, env(safe-area-inset-right))
      max(0.75rem, env(safe-area-inset-bottom)) max(0.75rem, env(safe-area-inset-left));
    max-width: 72rem;
    margin: 0 auto;
  }

  .play {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem 1rem;
  }

  h1 {
    font-size: 1.15rem;
    margin: 0;
    letter-spacing: 0.02em;
  }

  .levels {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem;
  }

  .levels a {
    padding: 0.15rem 0.4rem;
    font-size: 0.92rem;
    border-radius: 0.4rem;
    border: 1px solid var(--line);
    color: var(--text);
    text-decoration: none;
    font-variant-numeric: tabular-nums;
  }

  .levels a:nth-child(2n) {
    margin-right: 0.2rem;
  }

  .levels a.current {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .group {
    display: flex;
    gap: 0.25rem;
  }

  .toolbar button,
  .action {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.35rem 0.7rem;
    border-radius: 0.45rem;
    border: 1px solid var(--line);
    background: var(--raised);
    color: var(--text);
    touch-action: manipulation;
  }

  .toolbar button[aria-pressed="true"] {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }

  .action:disabled {
    opacity: 0.45;
  }

  .action.confirming {
    border-color: var(--warning);
    color: var(--warning);
  }

  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 1rem;
    margin: 0;
    font-size: 0.9rem;
  }

  .counts div {
    display: flex;
    gap: 0.35rem;
  }

  .counts dt {
    color: var(--muted);
  }

  .counts dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }

  .counts .used dd {
    color: var(--warning);
  }

  .message {
    min-height: 1.5rem;
    font-family: "DejaVu Sans Mono", Menlo, Consolas, monospace;
    font-size: 0.9rem;
  }

  .message p {
    margin: 0;
  }

  .solved {
    color: var(--success);
    font-weight: 600;
  }

  .controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  footer {
    font-size: 0.78rem;
    color: var(--muted);
  }

  footer p {
    margin: 0.15rem 0;
  }

  footer a {
    color: inherit;
  }

  /* A phone on its side puts the board left of everything else */
  @media (orientation: landscape) and (max-height: 540px) {
    .app {
      display: grid;
      grid-template-columns: 1fr 18.5rem;
      grid-template-rows: repeat(5, auto) 1fr;
      align-content: start;
      gap: 0.4rem 0.75rem;
      max-width: none;
      --pad-button-size: 2.6rem;
    }

    .app > :not(.play) {
      grid-column: 2;
    }

    .play {
      grid-column: 1;
      grid-row: 1 / -1;
    }

    footer,
    h1 {
      display: none;
    }

    .actions {
      flex-direction: column;
    }
  }

  /* Touch screens get the pad, keyboards get the key help */
  @media (pointer: fine) {
    .pad {
      display: none;
    }
  }

  @media (pointer: coarse) {
    .keys {
      display: none;
    }
  }
</style>
