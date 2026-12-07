//! `solve`: reads one request from standard input and searches the level.
//! Standard output gets one result line per improvement and the final result last.
//! Squares are x and y as the level file counts them.

use std::io::{self, Read, Write};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::board::{Board, DIRECTION_KEYS};
use crate::level::Level;
use crate::search::{Events, Objective, Options, Outcome, Phase, Push, Search};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    level: Level,
    objective: String,
    solution_count: usize,
    time_limit_seconds: f64,
    memory_megabytes: usize,
    /// How many threads search at once. Left out, every core gets one.
    #[serde(default)]
    threads: Option<usize>,
    phases: Vec<PhaseLine>,
    #[serde(default)]
    disable_pruning: bool,
    /// Known solutions to start from, such as the wiki's
    #[serde(default)]
    seeds: Vec<Vec<PushLine>>,
    /// A lower bound an earlier run proved
    #[serde(default)]
    proven_lower_bound: u32,
}

#[derive(Deserialize)]
struct PhaseLine {
    weight: f64,
    #[serde(default)]
    vicinity: Option<usize>,
}

#[derive(Serialize, Deserialize)]
struct PushLine {
    x: usize,
    y: usize,
    direction: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResultLine<'a> {
    objective: &'a str,
    solutions: Vec<SolutionLine>,
    timed_out: bool,
    lower_bound: u32,
    expanded: u64,
    seconds: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SolutionLine {
    pushes: Vec<PushLine>,
    push_count: usize,
    move_count: u32,
    plugged_boulders: Vec<String>,
}

struct Reporter<'a> {
    board: &'a Board,
    label: String,
    objective: &'a str,
    started: Instant,
    last_progress: Instant,
    rejected_seed: bool,
}

const SECONDS_BETWEEN_PROGRESS_LINES: u64 = 10;

impl Reporter<'_> {
    fn write_result(&self, outcome: &Outcome) {
        let solutions = outcome
            .solutions
            .iter()
            .map(|solution| SolutionLine {
                pushes: solution.pushes.iter().map(|&push| self.push_line(push)).collect(),
                push_count: solution.pushes.len(),
                move_count: solution.move_count,
                plugged_boulders: solution.plugged_boulders.clone(),
            })
            .collect();
        let line = ResultLine {
            objective: self.objective,
            solutions,
            timed_out: outcome.timed_out,
            lower_bound: outcome.lower_bound,
            expanded: outcome.expanded,
            seconds: self.started.elapsed().as_secs_f64(),
        };
        let text = serde_json::to_string(&line).expect("a result holds only numbers and text");
        let mut stdout = io::stdout().lock();
        writeln!(stdout, "{text}").expect("standard output is open");
        stdout.flush().expect("standard output is open");
    }

    fn push_line(&self, (from, direction): Push) -> PushLine {
        PushLine { x: self.board.x(from), y: self.board.y(from), direction: DIRECTION_KEYS[direction].to_string() }
    }
}

impl Events for Reporter<'_> {
    fn seed_replayed(&mut self, accepted: bool, cost: u32) {
        if accepted {
            eprintln!("{}: seed accepted at {cost}", self.label);
        } else {
            eprintln!("{}: seed rejected", self.label);
            self.rejected_seed = true;
        }
    }

    fn improved(&mut self, outcome: &Outcome) {
        let best = outcome.solutions.first().map_or(String::from("none"), |solution| format!("{} pushes / {} moves", solution.pushes.len(), solution.move_count));
        let seconds = self.started.elapsed().as_secs_f64();
        eprintln!("{}: best {best}, lower bound {}, {} expanded, {seconds:.1}s", self.label, outcome.lower_bound, outcome.expanded);
        self.write_result(outcome);
    }

    fn progress(&mut self, phase: Phase, expanded: u64, stored: usize, bound: u32) {
        if self.last_progress.elapsed() < Duration::from_secs(SECONDS_BETWEEN_PROGRESS_LINES) {
            return;
        }
        self.last_progress = Instant::now();
        let vicinity = phase.vicinity.map_or(String::new(), |vicinity| format!(" within {vicinity}"));
        eprintln!("{} weight {}{vicinity}: {expanded} expanded, {stored} stored, bound {bound}", self.label, phase.weight);
    }
}

pub fn run() -> Result<(), String> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).map_err(|error| error.to_string())?;
    let request: Request = serde_json::from_str(&input).map_err(|error| format!("request: {error}"))?;
    let objective = match request.objective.as_str() {
        "pushes" => Objective::Pushes,
        "moves" => Objective::Moves,
        other => return Err(format!("unknown objective {other}")),
    };
    let board = Board::new(&request.level)?;
    let options = Options {
        objective,
        solution_count: request.solution_count,
        time_limit: Duration::from_secs_f64(request.time_limit_seconds),
        detect_stuck: !request.disable_pruning,
        phases: request.phases.iter().map(|phase| Phase { weight: phase.weight, vicinity: phase.vicinity }).collect(),
        memory_bytes: request.memory_megabytes * 1024 * 1024,
        threads: request.threads.unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |cores| cores.get())),
    };
    let mut search = Search::new(&board, &request.level, options)?;
    let mut reporter = Reporter {
        board: &board,
        label: format!("{} {}", request.level.id, request.objective),
        objective: &request.objective,
        started: Instant::now(),
        last_progress: Instant::now(),
        rejected_seed: false,
    };
    eprintln!("{}: {} bytes per stored position, {} threads", reporter.label, search.bytes_per_position(), search.threads());
    search.trust_lower_bound(request.proven_lower_bound);
    for seed in &request.seeds {
        let pushes = seed.iter().map(|push| seed_push(&board, push)).collect::<Result<Vec<Push>, String>>()?;
        search.add_seed(&pushes, &mut reporter);
    }
    // A known solution that no longer replays means the rules here have drifted from the engine's
    if reporter.rejected_seed {
        return Err(format!("{}: a seed did not replay", reporter.label));
    }
    let outcome = search.run(&mut reporter);
    reporter.write_result(&outcome);
    Ok(())
}

fn seed_push(board: &Board, push: &PushLine) -> Result<Push, String> {
    let direction = DIRECTION_KEYS.iter().position(|&key| key == push.direction).ok_or(format!("unknown direction {}", push.direction))?;
    Ok((board.cell(push.x, push.y), direction))
}
