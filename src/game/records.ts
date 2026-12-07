export interface LevelRecord {
  solves: number;
  /** Solves with no undo and no hint */
  cleanSolves: number;
  fewestMoves: number;
  fewestPushes: number;
}

export interface RunRecord {
  runs: number;
  fastestMs: number;
  fewestMoves: number;
}

export interface Records {
  levels: Record<string, LevelRecord>;
  run: RunRecord | null;
}

const RECORDS_KEY = "sokoban.records";

export function loadRecords(): Records {
  const text = localStorage.getItem(RECORDS_KEY);
  if (!text) return { levels: {}, run: null };
  try {
    return JSON.parse(text) as Records;
  } catch {
    return { levels: {}, run: null };
  }
}

export function saveRecords(records: Records): void {
  localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
}

export function withLevelSolve(
  records: Records,
  levelId: string,
  solve: { moves: number; pushes: number; undos: number; hints: number },
): Records {
  const previous = records.levels[levelId];
  const clean = solve.undos === 0 && solve.hints === 0 ? 1 : 0;
  const level: LevelRecord = previous
    ? {
        solves: previous.solves + 1,
        cleanSolves: previous.cleanSolves + clean,
        fewestMoves: Math.min(previous.fewestMoves, solve.moves),
        fewestPushes: Math.min(previous.fewestPushes, solve.pushes),
      }
    : { solves: 1, cleanSolves: clean, fewestMoves: solve.moves, fewestPushes: solve.pushes };
  return { ...records, levels: { ...records.levels, [levelId]: level } };
}

export function withRunFinished(records: Records, run: { ms: number; moves: number }): Records {
  const previous = records.run;
  const best: RunRecord = previous
    ? { runs: previous.runs + 1, fastestMs: Math.min(previous.fastestMs, run.ms), fewestMoves: Math.min(previous.fewestMoves, run.moves) }
    : { runs: 1, fastestMs: run.ms, fewestMoves: run.moves };
  return { ...records, run: best };
}
