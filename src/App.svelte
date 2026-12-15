<script lang="ts">
  import {
    IconArrowBackUp,
    IconBulb,
    IconFlipHorizontal,
    IconFlipVertical,
    IconMenu2,
    IconPlayerPause,
    IconPlayerPlay,
    IconPlayerTrackNext,
    IconPlayerTrackPrev,
    IconRefresh,
    IconRoute,
    IconStairsUp,
    IconZoomIn,
  } from "@tabler/icons-svelte-runes";
  import { untrack } from "svelte";
  import { Tween } from "svelte/motion";
  import { MediaQuery } from "svelte/reactivity";
  import { fade } from "svelte/transition";
  import Board from "./components/Board.svelte";
  import DirectionPad from "./components/DirectionPad.svelte";
  import RolePicker from "./components/RolePicker.svelte";
  import { Attempt, type AttemptEvent } from "./game/attempt.svelte";
  import { FLOOR_COUNT } from "./game/deal";
  import {
    boulderCount,
    DIRECTION_STEPS,
    DIRECTIONS,
    hasBoulder,
    step,
    type Direction,
    type GameState,
  } from "./game/engine";
  import { cellIndex, cellX, cellY, countOpenTraps, insideLevel, LEVELS, type Level } from "./game/level";
  import { levelDirection, parseRoute, routeHash, type Flip } from "./game/orientation";
  import { PLAYBACK_SPEEDS, SolutionPlayback } from "./game/playback.svelte";
  import { Run } from "./game/run.svelte";
  import { solutionChoices, type SolutionChoice } from "./game/choices";
  import { wikiLetters } from "./game/letters";
  import { SOLUTIONS } from "./game/solution";
  import { firstHopelessState, isHopeless } from "./game/hopeless";
  import { loadRecords, saveRecords, withLevelSolve, withRunFinished } from "./game/records";
  import { hintLevel, knownHint, knownPushes, lastKnownState, type KnownPush } from "./game/hint";
  import type { HintRequest } from "./game/hint.worker";
  import type { SolverPush } from "./solver/solver";
  import type { Swipe } from "./game/swipe";
  import {
    loadAttempt,
    loadDrawing,
    loadRole,
    loadRun,
    loadSex,
    loadZoom,
    loadLetters,
    loadNextMove,
    loadSwipeTrail,
    saveAttempt,
    saveDrawing,
    saveRole,
    saveRun,
    saveSex,
    saveZoom,
    saveLetters,
    saveNextMove,
    saveSwipeTrail,
    type Drawing,
    type Role,
    type Sex,
  } from "./game/storage";

  const RUN_HASH = "#run";

  const CONFIRM_MS = 3000;
  const FADE_MS = 150;
  const FRAME_MS = 45;
  // A hint search stops here at the latest, so it never runs the CPU for long
  const HINT_SEARCH_SECONDS = 4;

  const SCREEN_DIRECTION_NAMES: Partial<Record<Direction, string>> = { h: "left", l: "right", k: "up", j: "down" };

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
  let inRun = $state(location.hash === RUN_HASH);
  let run: Run | null = $state.raw(savedRun() ?? (location.hash === RUN_HASH ? Run.deal(Date.now()) : null));

  let practiceLevel = $derived(route.level);
  // Bumped when the saved attempt is replaced, so it loads again
  let attemptVersion = $state(0);
  let practiceAttempt = $derived.by(() => {
    void attemptVersion;
    return new Attempt(practiceLevel, loadAttempt(practiceLevel.id));
  });
  let activeRun = $derived(inRun ? run : null);
  let attempt = $derived(activeRun ? activeRun.attempt : practiceAttempt);
  let level = $derived(activeRun ? activeRun.level : practiceLevel);
  let flip = $derived(activeRun ? activeRun.flip : route.flip);

  let showingSolution = $state(false);
  let solutionChoiceId = $state("wiki");
  let choices = $derived(showingSolution && !activeRun ? solutionChoices(practiceLevel) : []);
  let choice = $derived(choices.find((candidate) => candidate.id === solutionChoiceId) ?? choices[0] ?? null);
  let playback = $derived(
    choice ? new SolutionPlayback(practiceLevel, choice.steps, wikiLetters(practiceLevel, SOLUTIONS[practiceLevel.id])) : null,
  );
  let showLetters = $state(loadLetters());
  let showNextMove = $state(loadNextMove());
  let showSwipeTrail = $state(loadSwipeTrail());
  let pendingSwipe: Swipe | null = $state(null);
  let pendingDirection = $derived(pendingSwipe === "circle" ? null : pendingSwipe);
  let swipeTarget = $derived(pendingDirection && !playback ? squareToward(pendingDirection) : null);

  let drawing: Drawing = $state(loadDrawing());
  let zoom = $state(loadZoom());
  let records = $state.raw(loadRecords());
  // A hint holds only while the attempt has as many boards as when it was given
  let hint = $state.raw<{ stateCount: number; push: KnownPush } | null>(null);
  let noHint = $state.raw<{ stateCount: number; lastKnown: number } | null>(null);
  let searchingHint = $state(false);
  let cancelHintSearch: (() => void) | null = null;
  const knownPushTables = new Map<string, Map<string, KnownPush[]>>();
  let canZoom = $state(false);
  let role: Role = $state(loadRole());
  let sex: Sex = $state(loadSex());
  let confirming = $state(false);
  // The same screens the phone layouts in the styles apply to
  const phone = new MediaQuery("(orientation: portrait) and (max-width: 540px), (orientation: landscape) and (max-height: 540px)");
  let menuOpen = $state(false);

  let message = $derived(messageFor(attempt.lastEvent));
  let hopeless = $derived(isHopeless(level, attempt.current));
  let shownHint = $derived(!activeRun && hint?.stateCount === attempt.states.length ? hint.push : null);
  let highlights = $derived(boardHighlights());
  let shownNoHint = $derived(!activeRun && noHint?.stateCount === attempt.states.length ? noHint : null);
  let trapName = $derived(level.traps.some((trap) => trap.kind === "pit") ? "pit" : "hole");
  // The board count where the level first became unsolvable, to undo back past it
  let brokenAt = $derived(hopeless ? firstHopelessState(level, attempt.states) : null);
  let pushDirections = $derived(
    DIRECTIONS.filter((direction) => {
      const result = step(level, attempt.current, levelDirection(flip, direction));
      return result.event.type === "pushed";
    }),
  );
  let nextLevel = $derived(LEVELS[LEVELS.indexOf(practiceLevel) + 1]);
  let reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let fadeMs = reducedMotion ? 0 : FADE_MS;

  // Counts the frames of the last walk or roll shown so far
  const frameProgress = new Tween(0);
  let shownState = $derived(animatedState(attempt, frameProgress.current));
  let boardState = $derived(playback ? playback.shownState : shownState);
  let openTraps = $derived(countOpenTraps(boardState.traps));
  let boulders = $derived(boulderCount(boardState));

  $effect(() => {
    saveAttempt(practiceAttempt.level.id, practiceAttempt.snapshot());
  });

  $effect(() => {
    if (run) saveRun(run.snapshot());
  });

  $effect(() => {
    const shown = playback;
    return () => shown?.pause();
  });

  $effect(() => {
    const frames = attempt.frames;
    if (!frames) return;
    frameProgress.set(0, { duration: 0 });
    frameProgress.set(frames.length, { duration: reducedMotion ? 0 : frames.length * FRAME_MS });
  });

  function savedRun(): Run | null {
    const saved = loadRun();
    return saved ? new Run(saved) : null;
  }

  /** The board partway through the last walk or roll, until it has played out */
  function animatedState(attempt: Attempt, progress: number): GameState {
    const frames = attempt.frames;
    if (!frames) return attempt.current;
    const frame = Math.floor(progress);
    if (frame >= frames.length) return attempt.current;
    return frames[frame];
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

  function countText(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
  }

  function choiceName(choice: SolutionChoice): string {
    if (choice.source === "wiki") return "NetHackWiki";
    if (choice.rank > 0) return `${choice.objective === "pushes" ? "Pushes" : "Moves"} runner-up ${choice.rank}`;
    return choice.proven ? `Fewest ${choice.objective}` : `Fewest ${choice.objective} found`;
  }

  function flipText(flip: Flip): string {
    if (flip.horizontal && flip.vertical) return "flipped H and V";
    if (flip.horizontal) return "flipped H";
    if (flip.vertical) return "flipped V";
    return "not flipped";
  }

  function durationText(ms: number): string {
    const totalSeconds = Math.round(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = String(totalSeconds % 60).padStart(2, "0");
    if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`;
    return `${minutes}:${seconds}`;
  }

  function showHash(): void {
    route = parseRoute(location.hash);
    inRun = location.hash === RUN_HASH;
    if (inRun && !run) run = Run.deal(Date.now());
  }

  function showRoute(nextLevel: Level, nextFlip: Flip): void {
    location.hash = routeHash({ level: nextLevel, flip: nextFlip });
  }

  function moveOnScreen(direction: Direction): void {
    const levelStep = levelDirection(flip, direction);
    recordingProgress(() => {
      if (activeRun) activeRun.move(levelStep, Date.now());
      else attempt.move(levelStep);
    });
  }

  /** Records a solve or a finished run when this action is the one that completes it */
  function recordingProgress(action: () => void): void {
    const solvingAttempt = attempt;
    const wasSolved = solvingAttempt.solved;
    const runWasFinished = activeRun?.finished ?? true;
    action();
    if (!wasSolved && solvingAttempt.solved) {
      const solved = solvingAttempt.current;
      records = withLevelSolve(records, solvingAttempt.level.id, {
        moves: solved.moves,
        pushes: solved.pushes,
        undos: solvingAttempt.undos,
        hints: solvingAttempt.hints,
      });
    }
    if (activeRun && !runWasFinished && activeRun.finished) {
      records = withRunFinished(records, { ms: activeRun.finishedAt! - activeRun.startedAt, moves: activeRun.totalMoves() });
    }
    saveRecords(records);
  }

  /** A tap walks to the square and never pushes */
  function tapSquare(x: number, y: number): void {
    if (playback) return;
    const target = cellIndex(level, x, y);
    if (hasBoulder(attempt.current, target)) return;
    recordingProgress(() => {
      if (activeRun) activeRun.travel(target, Date.now());
      else attempt.travel(target);
    });
  }

  /** A swipe takes one step and pushes a boulder in the way */
  function swipeBoard(swipe: Swipe): void {
    if (playback) return;
    if (swipe === "circle") undo();
    else moveOnScreen(swipe);
  }

  /** The unflipped square one step from the hero in a screen direction, or null past the level's edge */
  function squareToward(direction: Direction): number | null {
    const move = DIRECTION_STEPS[levelDirection(flip, direction)];
    const hero = attempt.current.player;
    const x = cellX(level, hero) + move.dx;
    const y = cellY(level, hero) + move.dy;
    return insideLevel(level, x, y) ? cellIndex(level, x, y) : null;
  }

  /** A full run has no undo */
  function undo(): void {
    if (!activeRun) attempt.undo();
  }

  function boardHighlights(): number[] {
    if (playback) return showNextMove ? nextMoveSquares(playback) : [];
    if (shownHint) return [shownHint.boulder];
    return [];
  }

  function nextMoveSquares(playback: SolutionPlayback): number[] {
    const squares = [playback.nextBoulder, playback.nextDestination];
    return squares.filter((square) => square !== null);
  }

  function toggleNextMove(): void {
    showNextMove = !showNextMove;
    saveNextMove(showNextMove);
  }

  function toggleSwipeTrail(): void {
    showSwipeTrail = !showSwipeTrail;
    saveSwipeTrail(showSwipeTrail);
  }

  function toggleLetters(): void {
    showLetters = !showLetters;
    saveLetters(showLetters);
  }

  function toggleZoom(): void {
    zoom = !zoom;
    saveZoom(zoom);
  }

  function showAsModal(dialog: HTMLDialogElement): void {
    dialog.showModal();
  }

  /** A tap on the dimmed page around the menu lands on the dialog element itself */
  function closeOnBackdropTap(event: MouseEvent): void {
    if (event.target === event.currentTarget) menuOpen = false;
  }

  function chooseRole(choice: Role): void {
    role = choice;
    saveRole(choice);
  }

  function chooseSex(choice: Sex): void {
    sex = choice;
    saveSex(choice);
  }

  function chooseDrawing(choice: Drawing): void {
    drawing = choice;
    saveDrawing(choice);
  }

  /** Restart and New run wipe progress and take a second tap to confirm */
  function confirmThen(action: () => void): void {
    if (!confirming) {
      confirming = true;
      setTimeout(() => (confirming = false), CONFIRM_MS);
      return;
    }
    confirming = false;
    action();
  }

  function stepSolution(playback: SolutionPlayback, forward: boolean): void {
    playback.pause();
    if (forward) playback.forward();
    else playback.back();
  }

  $effect(() => {
    void attempt.states.length;
    untrack(() => cancelHintSearch?.());
  });

  function knownPushTable(level: Level): Map<string, KnownPush[]> {
    let table = knownPushTables.get(level.id);
    if (!table) {
      table = knownPushes(level, solutionChoices(level).map((choice) => choice.steps));
      knownPushTables.set(level.id, table);
    }
    return table;
  }

  /** A known solution's next push if there is one, otherwise a short search in a worker */
  async function askHint(): Promise<void> {
    const stateCount = attempt.states.length;
    const table = knownPushTable(level);
    const known = knownHint(level, attempt.current, table);
    if (known) {
      showHint(stateCount, known);
      return;
    }
    searchingHint = true;
    try {
      const found = await searchHint(level, attempt.current);
      if (attempt.states.length !== stateCount) return;
      if (found) showHint(stateCount, found);
      else noHint = { stateCount, lastKnown: lastKnownState(attempt.states, table) };
    } finally {
      searchingHint = false;
    }
  }

  function showHint(stateCount: number, push: KnownPush): void {
    hint = { stateCount, push };
    attempt.hints += 1;
  }

  /** Runs the solver off the main thread; the worker shuts down when it answers or is cancelled */
  function searchHint(searchLevel: Level, state: GameState): Promise<KnownPush | null> {
    const worker = new Worker(new URL("./game/hint.worker.ts", import.meta.url), { type: "module" });
    return new Promise((resolve) => {
      cancelHintSearch = () => {
        worker.terminate();
        cancelHintSearch = null;
        resolve(null);
      };
      worker.onmessage = (event: MessageEvent<SolverPush | null>) => {
        worker.terminate();
        cancelHintSearch = null;
        const push = event.data;
        resolve(push ? { boulder: cellIndex(searchLevel, push.x, push.y), push: push.direction } : null);
      };
      const request: HintRequest = { level: hintLevel(searchLevel, state), seconds: HINT_SEARCH_SECONDS };
      worker.postMessage(request);
    });
  }

  /** Ends playback and continues from the pushes shown so far as a normal attempt */
  function playFromHere(playback: SolutionPlayback, choice: SolutionChoice): void {
    playback.pause();
    const actions = choice.steps.slice(0, playback.pushesShown).map((solutionStep) => [...solutionStep.walk, solutionStep.push]);
    saveAttempt(practiceLevel.id, { actions, undos: 0 });
    attemptVersion += 1;
    showingSolution = false;
  }

  function togglePlayback(playback: SolutionPlayback): void {
    if (playback.playing) playback.pause();
    else playback.play();
  }

  function handlePlaybackKey(playback: SolutionPlayback, event: KeyboardEvent): void {
    if (event.key === "ArrowLeft" || event.key === "h") stepSolution(playback, false);
    else if (event.key === "ArrowRight" || event.key === "l") stepSolution(playback, true);
    else if (event.key === " ") togglePlayback(playback);
    else return;
    event.preventDefault();
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.target instanceof Element && event.target.closest(".role-picker")) return;
    if (playback) {
      handlePlaybackKey(playback, event);
      return;
    }
    if (event.key === "<" && activeRun) {
      event.preventDefault();
      activeRun.climb();
      return;
    }
    const undoChord = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z";
    if (undoChord || (!event.ctrlKey && !event.metaKey && (event.key === "Backspace" || event.key === "z"))) {
      event.preventDefault();
      undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const direction = NUMPAD_DIRECTIONS[event.code] ?? KEY_DIRECTIONS[event.key];
    if (!direction) return;
    event.preventDefault();
    moveOnScreen(direction);
  }
</script>

<svelte:window onkeydown={handleKeydown} onhashchange={showHash} />

{#snippet options()}
  <div class="group" role="group" aria-label="Drawing">
    <button type="button" aria-pressed={drawing === "tiles"} onclick={() => chooseDrawing("tiles")}>Tiles</button>
    <button type="button" aria-pressed={drawing === "ascii"} onclick={() => chooseDrawing("ascii")}>ASCII</button>
  </div>
  <button
    type="button"
    class="swipe-trail-toggle"
    aria-label="Swipe trail"
    aria-pressed={showSwipeTrail}
    onclick={toggleSwipeTrail}
  >
    Trail
  </button>
  {#if canZoom}
    <button type="button" aria-pressed={zoom} onclick={toggleZoom}>
      <IconZoomIn size={18} /> Zoom
    </button>
  {/if}
  {#if drawing === "tiles"}
    <RolePicker {role} {sex} onrole={chooseRole} onsex={chooseSex} {fadeMs} />
  {/if}
{/snippet}

{#snippet scores()}
  <dl class="counts">
    {#if activeRun}
      <div><dt>Floor</dt><dd>{activeRun.floorIndex + 1} of {FLOOR_COUNT}</dd></div>
      <div><dt>Moves</dt><dd>{activeRun.totalMoves()}</dd></div>
      <div><dt>Pushes</dt><dd>{activeRun.totalPushes()}</dd></div>
    {:else if playback}
      <div><dt>Moves</dt><dd>{boardState.moves}</dd></div>
      <div><dt>Pushes</dt><dd>{playback.pushesShown} of {playback.pushCount}</dd></div>
    {:else}
      <div><dt>Moves</dt><dd>{attempt.current.moves}</dd></div>
      <div><dt>Pushes</dt><dd>{attempt.current.pushes}</dd></div>
      <div class:used={attempt.undos > 0}><dt>Undos</dt><dd>{attempt.undos}</dd></div>
      {#if attempt.hints > 0}
        <div class="used"><dt>Hints</dt><dd>{attempt.hints}</dd></div>
      {/if}
    {/if}
    <div><dt>Holes left</dt><dd>{openTraps}</dd></div>
    <div><dt>Spare boulders</dt><dd>{boulders - openTraps}</dd></div>
  </dl>
  {#if !activeRun && !playback && records.levels[level.id]}
    {@const best = records.levels[level.id]}
    <p class="best">
      Your best: {countText(best.fewestMoves, "move", "moves")}, {countText(best.fewestPushes, "push", "pushes")}.
      Solved {countText(best.solves, "time", "times")}, {best.cleanSolves} without undo or hint.
    </p>
  {/if}
{/snippet}

{#snippet credits()}
  <p>
    Levels from NetHack 5.0. Painted tiles by Kevin Tam. Both under the
    <a href="license.txt">NetHack General Public License</a>.
  </p>
{/snippet}

<main class="app">
  <header class="top">
    <h1>NetHack Sokoban</h1>
    <a href={RUN_HASH} class="run-link" class:current={inRun} aria-current={inRun ? "page" : undefined}>Full run</a>
    <nav class="levels" aria-label="Levels">
      {#each LEVELS as choice (choice.id)}
        {@const current = !inRun && choice === practiceLevel}
        <a
          href={routeHash({ level: choice, flip: route.flip })}
          class:current
          aria-current={current ? "page" : undefined}>{choice.id}</a
        >
      {/each}
    </nav>
  </header>

  <div class="toolbar">
    {#if !activeRun}
      <div class="group" role="group" aria-label="Orientation">
        <button
          type="button"
          aria-label="Flip H"
          aria-pressed={flip.horizontal}
          onclick={() => showRoute(level, { ...flip, horizontal: !flip.horizontal })}
        >
          <IconFlipHorizontal size={18} />
          {phone.current ? "H" : "Flip H"}
        </button>
        <button
          type="button"
          aria-label="Flip V"
          aria-pressed={flip.vertical}
          onclick={() => showRoute(level, { ...flip, vertical: !flip.vertical })}
        >
          <IconFlipVertical size={18} />
          {phone.current ? "V" : "Flip V"}
        </button>
      </div>
      <button type="button" aria-pressed={showingSolution} onclick={() => (showingSolution = !showingSolution)}>
        <IconRoute size={18} /> Solution
      </button>
    {/if}
    {#if phone.current}
      <button type="button" class="menu-button" aria-haspopup="dialog" onclick={() => (menuOpen = true)}>
        <IconMenu2 size={18} /> Menu
      </button>
    {:else}
      {@render options()}
    {/if}
  </div>

  {#if phone.current && menuOpen}
    <!-- The dialog closes itself on Escape. The tap handler only catches the dimmed page around it. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <dialog
      class="menu"
      aria-label="Menu"
      {@attach showAsModal}
      in:fade={{ duration: fadeMs }}
      onclose={() => (menuOpen = false)}
      onclick={closeOnBackdropTap}
    >
      <div class="menu-content">
        <div class="toolbar">{@render options()}</div>
        {@render scores()}
        <div class="credits">{@render credits()}</div>
        <button type="button" class="action" onclick={() => (menuOpen = false)}>Close</button>
      </div>
    </dialog>
  {:else if !phone.current}
    {@render scores()}
  {/if}

  <div class="message" class:summary-shown={activeRun?.finished} aria-live="polite">
    {#if playback && choice}
      <p>
        {#if choice.url}
          {@const note = choice.notes[Math.min(playback.pushesShown, choice.notes.length - 1)]}
          {#if note}
            {#key note}
              <span class="note" in:fade={{ duration: fadeMs }}>{note}</span>
            {/key}
          {/if}
          <span class="credit">
            Solution from <a href={choice.url}>NetHackWiki</a>, under
            <a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a>.
          </span>
        {:else if choice.rank > 0}
          Found by this app's solver. It plugs the holes with different boulders than the solutions above it.
        {:else if choice.proven}
          Found by this app's solver. No solution needs fewer {choice.objective}.
        {:else if choice.lowerBound > 0}
          Found by this app's solver. A better one may exist. None can use fewer than {choice.lowerBound}
          {choice.objective}.
        {:else}
          Found by this app's solver. A better one may exist.
        {/if}
      </p>
    {:else if activeRun?.finished}
      <div class="summary" in:fade={{ duration: fadeMs }}>
        <p class="solved">Run complete</p>
        <ul>
          {#each activeRun.floors as floor, index (index)}
            {@const result = activeRun.results[index]}
            <li>
              Floor {index + 1}: {floor.levelId}, {flipText(floor.flip)}. {countText(result.moves, "move", "moves")},
              {countText(result.pushes, "push", "pushes")}.
            </li>
          {/each}
        </ul>
        <p>
          Total: {durationText((activeRun.finishedAt ?? 0) - activeRun.startedAt)}, {countText(
            activeRun.totalMoves(),
            "move",
            "moves",
          )}, {countText(activeRun.totalPushes(), "push", "pushes")}.
        </p>
        {#if records.run}
          <p>
            Your fastest run: {durationText(records.run.fastestMs)}. Your fewest moves in a run:
            {records.run.fewestMoves}.
          </p>
        {/if}
      </div>
    {:else if brokenAt !== null}
      <div class="warning" in:fade={{ duration: fadeMs }}>
        <p>This level can no longer be solved. Too few boulders can still reach a {trapName}.</p>
        {#if !activeRun && brokenAt > 0}
          <button type="button" class="action" onclick={() => attempt.undoTo(brokenAt!)}>
            <IconArrowBackUp size={18} /> Undo to before push {attempt.states[brokenAt].pushes}
          </button>
        {/if}
      </div>
    {:else if shownHint}
      <p in:fade={{ duration: fadeMs }}>
        Push the highlighted boulder {SCREEN_DIRECTION_NAMES[levelDirection(flip, shownHint.push)]}.
      </p>
    {:else if searchingHint}
      <p in:fade={{ duration: fadeMs }}>Looking for a hint.</p>
    {:else if shownNoHint}
      {@const pushesKnown = attempt.states[shownNoHint.lastKnown].pushes}
      <div class="warning" in:fade={{ duration: fadeMs }}>
        <p>
          No hint found. Your moves left every known solution
          {pushesKnown === 0 ? "at the start" : `after push ${pushesKnown}`}.
        </p>
        <button type="button" class="action" onclick={() => attempt.undoTo(shownNoHint!.lastKnown + 1)}>
          <IconArrowBackUp size={18} />
          {pushesKnown === 0 ? "Undo to the start" : `Undo to push ${pushesKnown}`}
        </button>
      </div>
    {:else if activeRun && attempt.solved}
      <p class="solved" in:fade={{ duration: fadeMs }}>Head up the stairs.</p>
    {:else if !activeRun && attempt.solved}
      <p class="solved" in:fade={{ duration: fadeMs }}>
        Solved with {countText(attempt.undos, "undo", "undos")}{attempt.hints > 0
          ? ` and ${countText(attempt.hints, "hint", "hints")}`
          : ""}.
        {#if nextLevel}
          <a href={routeHash({ level: nextLevel, flip: route.flip })}>Play {nextLevel.id}</a>
        {/if}
      </p>
    {:else if message}
      {#key attempt.lastEvent}
        <p in:fade={{ duration: fadeMs }}>{message}</p>
      {/key}
    {:else if attempt.current.moves === 0}
      <p class="touch-help" in:fade={{ duration: fadeMs }}>Tap a square to walk there. Swipe to push a boulder.</p>
    {/if}
  </div>

  <div class="play">
    <Board
      {level}
      gameState={boardState}
      {flip}
      {drawing}
      {role}
      {sex}
      ontap={tapSquare}
      onswipe={swipeBoard}
      bind:pendingSwipe
      {zoom}
      bind:canZoom
      {highlights}
      letters={playback && showLetters ? playback.shownLetters : null}
      {showSwipeTrail}
      {swipeTarget}
    />
  </div>

  <div class="controls">
    <div class="actions">
      {#if playback}
        <select
          class="solution-picker"
          aria-label="Solution"
          value={choice?.id}
          onchange={(event) => (solutionChoiceId = event.currentTarget.value)}
        >
          {#each choices as option (option.id)}
            <option value={option.id}>
              {choiceName(option)}: {option.pushCount} pushes, {option.moveCount} moves
            </option>
          {/each}
        </select>
        <div class="group" role="group" aria-label="Solution playback">
          <button type="button" class="action" aria-label="Back one push" onclick={() => stepSolution(playback, false)}>
            <IconPlayerTrackPrev size={20} />
          </button>
          <button type="button" class="action" onclick={() => togglePlayback(playback)}>
            {#if playback.playing}
              <IconPlayerPause size={20} /> Pause
            {:else}
              <IconPlayerPlay size={20} /> Play
            {/if}
          </button>
          <button type="button" class="action" aria-label="Forward one push" onclick={() => stepSolution(playback, true)}>
            <IconPlayerTrackNext size={20} />
          </button>
        </div>
        <button type="button" class="action" aria-pressed={showLetters} onclick={toggleLetters}>Letters</button>
        <button type="button" class="action" aria-pressed={showNextMove} onclick={toggleNextMove}>Next move</button>
        {#if choice}
          <button type="button" class="action" onclick={() => playFromHere(playback, choice)}>Play from here</button>
        {/if}
        <div class="group speeds" role="group" aria-label="Playback speed">
          {#each PLAYBACK_SPEEDS as speed (speed)}
            <button
              type="button"
              class="action speed"
              aria-pressed={playback.speed === speed}
              onclick={() => (playback.speed = speed)}>{speed}×</button
            >
          {/each}
        </div>
      {:else if activeRun}
        {#if activeRun.canClimb}
          <button type="button" class="action" in:fade={{ duration: fadeMs }} onclick={() => activeRun.climb()}>
            <IconStairsUp size={20} /> Go up
          </button>
        {/if}
        <button
          type="button"
          class="action"
          class:confirming
          onclick={() => confirmThen(() => (run = Run.deal(Date.now())))}
        >
          <IconRefresh size={20} />
          {confirming ? "Tap again to start a new run" : "New run"}
        </button>
      {:else}
        <button type="button" class="action" disabled={searchingHint || attempt.solved} onclick={askHint}>
          <IconBulb size={20} /> Hint
        </button>
        <button type="button" class="action" disabled={!attempt.canUndo} onclick={undo}>
          <IconArrowBackUp size={20} /> Undo
        </button>
        <button type="button" class="action" class:confirming onclick={() => confirmThen(() => attempt.restart())}>
          <IconRefresh size={20} />
          {confirming ? "Tap again to restart" : "Restart"}
        </button>
      {/if}
    </div>
    {#if !playback}
      <div class="pad">
        <DirectionPad onmove={moveOnScreen} {pushDirections} {pendingDirection} />
      </div>
    {/if}
  </div>

  <footer>
    <p class="keys">
      {#if playback}
        Step with the left and right arrow keys. Play or pause with Space.
      {:else if activeRun}
        Move with the arrow keys, hjklyubn or the numpad. Tap a square to walk there. Climb with &lt;.
      {:else}
        Move with the arrow keys, hjklyubn or the numpad. Tap a square to walk there. Undo with Backspace or z.
      {/if}
    </p>
    {@render credits()}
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

  .levels a,
  .run-link {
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

  .levels a.current,
  .run-link.current {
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

  .solution-picker {
    font: inherit;
    max-width: 100%;
    padding: 0.35rem 0.5rem;
    border-radius: 0.45rem;
    border: 1px solid var(--line);
    background: var(--raised);
    color: var(--text);
  }

  .action.speed {
    padding: 0.35rem 0.55rem;
    font-variant-numeric: tabular-nums;
  }

  .toolbar button[aria-pressed="true"],
  .action[aria-pressed="true"] {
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

  /* A fixed height, so a message appearing never resizes the board. Longer text scrolls. */
  .message {
    height: calc(3 * 1.35em);
    line-height: 1.35;
    overflow-y: auto;
    font-family: "DejaVu Sans Mono", Menlo, Consolas, monospace;
    font-size: 0.9rem;
  }

  /* The finished run's summary needs room, and nothing is left to play */
  .message.summary-shown {
    height: auto;
  }

  .message p {
    margin: 0;
  }

  .summary ul {
    margin: 0.25rem 0;
    padding: 0;
    list-style: none;
  }

  .best {
    margin: 0;
    font-size: 0.85rem;
    color: var(--muted);
  }

  .note {
    display: block;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 0.95rem;
    margin-bottom: 0.2rem;
  }

  .credit {
    display: block;
    color: var(--muted);
    font-size: 0.8rem;
  }

  .warning {
    color: var(--warning);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
  }

  .warning .action {
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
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
    /* Lets the solution picker shrink to the column's width */
    min-width: 0;
  }

  footer,
  .credits {
    font-size: 0.78rem;
    color: var(--muted);
  }

  footer p,
  .credits :global(p) {
    margin: 0.15rem 0;
  }

  footer a,
  .credits :global(a) {
    color: inherit;
  }

  .menu-button {
    margin-left: auto;
  }

  .menu {
    width: min(24rem, calc(100vw - 1.5rem));
    max-height: calc(100dvh - 1.5rem);
    padding: 0;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    background: var(--page);
    color: var(--text);
  }

  .menu::backdrop {
    background: rgb(0 0 0 / 0.5);
  }

  .menu-content {
    display: flex;
    flex-direction: column;
    align-items: start;
    gap: 0.75rem;
    padding: 0.75rem;
  }

  .touch-help {
    color: var(--muted);
  }

  /* A phone on its side puts the board left of everything else */
  @media (orientation: landscape) and (max-height: 540px) {
    .app {
      display: grid;
      grid-template-columns: 1fr 18.5rem;
      /* The toolbar's row takes the height the other rows leave */
      grid-template-rows: auto minmax(0, 1fr) auto auto auto;
      gap: 0.4rem 0.75rem;
      max-width: none;
    }

    .app > :not(.play) {
      grid-column: 2;
    }

    .play {
      grid-column: 1;
      grid-row: 1 / -1;
    }

    .toolbar {
      align-content: start;
      overflow-y: auto;
    }

    /* The speeds shrink to share a row with Play from here */
    .speeds,
    .action.speed {
      flex: 1;
    }

    .action.speed {
      justify-content: center;
      padding-inline: 0;
    }

    footer,
    h1,
    .pad {
      display: none;
    }
  }

  /* A phone held upright gives the board the screen's full width */
  @media (orientation: portrait) and (max-width: 540px) {
    .app {
      padding-inline: 0;
      gap: 0.4rem;
    }

    .app > :not(.play, .menu) {
      margin-inline: 0.75rem;
    }

    /* Narrower links keep Full run and the eight levels on one row */
    .top {
      gap: 0.4rem;
    }

    .levels a,
    .run-link {
      padding-inline: 0.3rem;
    }

    footer,
    h1,
    .pad {
      display: none;
    }
  }

  /* Touch screens get the pad, the swipe help and the swipe trail's switch. Keyboards get the key help. */
  @media (pointer: fine) {
    .pad,
    .touch-help,
    .toolbar .swipe-trail-toggle {
      display: none;
    }
  }

  @media (pointer: coarse) {
    .keys {
      display: none;
    }
  }
</style>
