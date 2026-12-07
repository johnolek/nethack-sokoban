//! Searches for the fewest pushes or moves that fill every pit and hole.
//! Each phase is an A* search that trusts the lower bound `weight` times over.
//!
//! Threads share the work by position (`worker.rs`) and run in rounds. A round expands positions of
//! the lowest priority open anywhere, then this module hands over the mail. A higher priority
//! starts only when none is left at the current one. That order is what proves the lower bound.

use std::time::{Duration, Instant};

use crate::board::{Board, Cell, Walk};
use crate::level::Level;
use crate::packing::Packing;
use crate::position::Position;
use crate::table::{Table, NO_PARENT};
use crate::worker::{move_boulder, Round, Shared, Worker, MOST_EXPANSIONS_IN_A_ROUND, NO_COST};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Objective {
    Pushes,
    Moves,
}

pub struct Options {
    pub objective: Objective,
    pub solution_count: usize,
    pub time_limit: Duration,
    pub detect_stuck: bool,
    /// The search phases in order, sharing the time
    pub phases: Vec<Phase>,
    /// The most memory the search may hold: tables, waiting lists and mail together
    pub memory_bytes: usize,
    pub threads: usize,
}

#[derive(Clone, Copy)]
pub struct Phase {
    /// How many times over the search trusts the lower bound. Above 1 finds solutions sooner.
    pub weight: f64,
    /// Boulders may rest only within this many squares of where a known solution's boulders rested.
    /// Such a phase can shorten a solution but proves nothing about the lower bound.
    pub vicinity: Option<usize>,
}

impl Phase {
    fn proves_lower_bound(&self, objective: Objective) -> bool {
        self.weight == 1.0 && self.vicinity.is_none() && objective == Objective::Pushes
    }
}

/// One push: the boulder's square before it moves, and the direction as an index into h, j, k, l
pub type Push = (Cell, usize);

#[derive(Clone)]
pub struct Solution {
    pub pushes: Vec<Push>,
    pub move_count: u32,
    /// Starting squares of the boulders that plug a pit or hole, as "x,y", sorted
    pub plugged_boulders: Vec<String>,
    cost: u32,
}

pub struct Outcome {
    /// The best solution first, then runners-up that each plug a different set of boulders
    pub solutions: Vec<Solution>,
    /// The last phase ran out of time or memory before it finished
    pub timed_out: bool,
    /// No solution costs less than this. Always 0 for moves, whose search bound is not proven safe.
    pub lower_bound: u32,
    pub expanded: u64,
}

pub trait Events {
    fn seed_replayed(&mut self, accepted: bool, cost: u32);
    /// A better solution turned up, or the proven lower bound rose
    fn improved(&mut self, outcome: &Outcome);
    fn progress(&mut self, phase: Phase, expanded: u64, stored: usize, bound: u32);
}

struct PhaseEnd {
    exhausted: bool,
    lowest_bound: u32,
}

pub struct Search<'a> {
    board: &'a Board,
    options: Options,
    start: Position,
    shared: Shared<'a>,
    workers: Vec<Worker<'a>>,
    /// `inboxes[to][from]` is the mail one worker wrote for another in the latest round
    inboxes: Vec<Vec<Vec<u8>>>,
    /// The best solution for each set of plugged boulders, kept across phases
    kept: Vec<Solution>,
    expanded: u64,
    /// No solution costs fewer pushes than this. It only rises.
    lower_bound: u32,
}

impl<'a> Search<'a> {
    pub fn new(board: &'a Board, level: &Level, options: Options) -> Result<Search<'a>, String> {
        let start = Position::start(board, level);
        let packing = Packing::new(board, start.boulders.len())?;
        let threads = options.threads.max(1);
        // A position names its parent by one number across all tables, and one value means "no parent"
        let most_slots = (NO_PARENT as usize - 1) / threads;
        // The tables are sized once. The waiting lists grow as the tables fill, and a phase stops
        // when both together pass the budget. A list entry is about a seventh of a table slot.
        let table_bytes = options.memory_bytes / 6 * 5;
        let mut workers = Vec::new();
        for index in 0..threads {
            let table = Table::new(packing.key_bytes(), table_bytes / threads, most_slots);
            workers.push(Worker::new(board, index, threads, table, packing.key_bytes()));
        }
        let shared = Shared {
            board,
            packing,
            objective: options.objective,
            detect_stuck: options.detect_stuck,
            worker_count: threads,
            slots_per_worker: workers[0].table.slots(),
        };
        Ok(Search {
            board,
            options,
            start,
            shared,
            workers,
            inboxes: vec![vec![Vec::new(); threads]; threads],
            kept: Vec::new(),
            expanded: 0,
            lower_bound: 0,
        })
    }

    pub fn bytes_per_position(&self) -> usize {
        self.workers[0].table.record_bytes()
    }

    pub fn threads(&self) -> usize {
        self.workers.len()
    }

    /// Replays a known solution, such as the wiki's, and keeps it when every push is legal and it solves the level.
    /// The search then looks only for better ones.
    pub fn add_seed(&mut self, pushes: &[Push], events: &mut dyn Events) {
        match self.replay(pushes) {
            Some(solution) => {
                events.seed_replayed(true, solution.cost);
                self.keep_if_distinct(solution, events);
            }
            None => events.seed_replayed(false, 0),
        }
    }

    /// A lower bound an earlier run proved for this level and objective
    pub fn trust_lower_bound(&mut self, lower_bound: u32) {
        self.lower_bound = self.lower_bound.max(lower_bound);
    }

    pub fn run(&mut self, events: &mut dyn Events) -> Outcome {
        let started = Instant::now();
        let phases = self.options.phases.clone();
        let mut timed_out = true;
        for (index, &phase) in phases.iter().enumerate() {
            let phases_left = (phases.len() - index) as u32;
            let time_left = self.options.time_limit.saturating_sub(started.elapsed());
            let end = self.run_phase(phase, Instant::now() + time_left / phases_left, events);
            timed_out = !end.exhausted;
            if phase.proves_lower_bound(self.options.objective) {
                self.lower_bound = self.lower_bound.max(end.lowest_bound);
            }
        }
        self.outcome(timed_out)
    }

    fn outcome(&self, timed_out: bool) -> Outcome {
        let mut solutions = self.kept.clone();
        solutions.sort_by_key(|solution| solution.cost);
        solutions.truncate(self.options.solution_count);
        let lower_bound = self.lower_bound.min(self.best_cost());
        Outcome { solutions, timed_out, lower_bound, expanded: self.expanded }
    }

    fn best_cost(&self) -> u32 {
        self.kept.iter().map(|solution| solution.cost).min().unwrap_or(NO_COST)
    }

    /// Weighted phases look for runners-up too, so they follow paths that beat the worst solution kept.
    /// A weight 1 phase only has to prove the best one.
    fn cost_to_beat(&self, phase: Phase) -> u32 {
        if phase.weight == 1.0 {
            return self.best_cost();
        }
        let mut costs: Vec<u32> = self.kept.iter().map(|solution| solution.cost).collect();
        costs.sort_unstable();
        costs.get(self.options.solution_count - 1).copied().unwrap_or(NO_COST)
    }

    fn run_phase(&mut self, phase: Phase, deadline: Instant, events: &mut dyn Events) -> PhaseEnd {
        let doubled_weight = (phase.weight * 2.0).round() as usize;
        let may_rest = phase.vicinity.map_or(Vec::new(), |vicinity| self.squares_near_solutions(vicinity));
        for worker in &mut self.workers {
            worker.start_phase();
        }
        for mail in self.inboxes.iter_mut().flatten() {
            mail.clear();
        }
        let mut cost_to_beat = self.cost_to_beat(phase);
        let most_expansions = MOST_EXPANSIONS_IN_A_ROUND;
        self.store_start(&Round { doubled_weight, may_rest: &may_rest, cost_to_beat, layer: 0, most_expansions });
        let mut layer = 0;
        loop {
            let round = Round { doubled_weight, may_rest: &may_rest, cost_to_beat, layer, most_expansions };
            self.run_round(&round);
            let expanded_in_round: u64 = self.workers.iter().map(|worker| worker.expanded).sum();
            self.expanded += expanded_in_round;
            let mail_bytes = self.deliver_mail();
            self.keep_goals(events);
            cost_to_beat = self.cost_to_beat(phase);

            let table_is_full = self.workers.iter().any(|worker| worker.lowest_turned_away != NO_COST);
            if table_is_full || self.bytes_held() > self.options.memory_bytes || Instant::now() > deadline {
                match self.lowest_waiting_bound(&round) {
                    Some(lowest_bound) => return PhaseEnd { exhausted: false, lowest_bound },
                    None => break,
                }
            }
            if expanded_in_round == 0 && mail_bytes == 0 {
                let next_layer = self.workers.iter_mut().filter_map(|worker| worker.lowest_open_priority()).min();
                let Some(next_layer) = next_layer else { break };
                // At weight 1 a priority is twice the cost plus bound, so nothing left can pay off
                if phase.weight == 1.0 && (next_layer / 2) as u32 >= cost_to_beat {
                    break;
                }
                layer = next_layer;
                let proven = (layer / 2) as u32;
                if phase.proves_lower_bound(self.options.objective) && proven > self.lower_bound {
                    self.lower_bound = proven;
                    events.improved(&self.outcome(true));
                }
            }
            let stored = self.workers.iter().map(|worker| worker.table.stored()).sum();
            events.progress(phase, self.expanded, stored, (layer / 2) as u32);
        }
        let best = self.best_cost();
        // With nothing left to search and no solution, the level cannot be solved and no bound says more
        let lowest_bound = if best == NO_COST { self.lower_bound } else { best };
        PhaseEnd { exhausted: true, lowest_bound }
    }

    fn bytes_held(&self) -> usize {
        let workers: usize = self.workers.iter().map(|worker| worker.bytes()).sum();
        let mail: usize = self.inboxes.iter().flatten().map(Vec::capacity).sum();
        workers + mail
    }

    /// The lowest cost plus bound among positions not yet expanded, or None when none is left.
    /// No solution still to be found costs less. Only a weight 1 phase reads it, where a priority is twice that sum.
    fn lowest_waiting_bound(&mut self, round: &Round) -> Option<u32> {
        // A position still in the mail has no priority until its owner stores it
        self.run_round(&Round { most_expansions: 0, ..*round });
        let lowest_open = self.workers.iter_mut().filter_map(|worker| worker.lowest_open_priority()).min();
        let lowest_open = lowest_open.map(|priority| (priority / 2) as u32);
        let turned_away = self.workers.iter().map(|worker| worker.lowest_turned_away).min().filter(|&bound| bound != NO_COST);
        match (lowest_open, turned_away) {
            (Some(open), Some(turned_away)) => Some(open.min(turned_away)),
            (open, turned_away) => open.or(turned_away),
        }
    }

    fn store_start(&mut self, round: &Round) {
        if self.start.open_traps == 0 {
            return;
        }
        let key_hero = self.key_hero(&self.start);
        let mut key = vec![0u8; self.shared.packing.key_bytes()];
        self.shared.packing.pack(&self.start.boulders, self.start.open_traps, key_hero, &mut key);
        let owner = self.shared.owner(&key);
        self.workers[owner].store(&self.shared, round, &key, NO_PARENT, 0);
    }

    /// The hero square a position is stored under
    fn key_hero(&self, position: &Position) -> Cell {
        if self.options.objective == Objective::Moves {
            return position.hero;
        }
        let mut occupied = vec![0u8; self.board.size];
        let mut walk = Walk::new(self.board);
        position.occupy(&mut occupied);
        self.board.walk_distances(position.hero, position.open_traps, &occupied, &mut walk);
        walk.representative()
    }

    /// Every worker stores its mail and expands, each on its own thread
    fn run_round(&mut self, round: &Round) {
        let shared = &self.shared;
        if self.workers.len() == 1 {
            self.workers[0].run_round(shared, round, &self.inboxes[0]);
            return;
        }
        std::thread::scope(|scope| {
            for (worker, inbox) in self.workers.iter_mut().zip(&self.inboxes) {
                scope.spawn(move || worker.run_round(shared, round, inbox));
            }
        });
    }

    /// Moves what each worker wrote for the others into their inboxes. Returns how many bytes that was.
    fn deliver_mail(&mut self) -> usize {
        let mut bytes = 0;
        for (from, worker) in self.workers.iter_mut().enumerate() {
            for (to, outbox) in worker.outboxes.iter_mut().enumerate() {
                std::mem::swap(&mut self.inboxes[to][from], outbox);
                bytes += self.inboxes[to][from].len();
            }
        }
        bytes
    }

    fn keep_goals(&mut self, events: &mut dyn Events) {
        for index in 0..self.workers.len() {
            let goals = std::mem::take(&mut self.workers[index].goals);
            for goal in &goals {
                let mut pushes = self.pushes_to(goal.parent);
                pushes.push(goal.last_push);
                // A search that reaches the goal reaches it thousands of ways. Most plug the same boulders at no less cost.
                let plugged_boulders = self.plugged_boulders(&pushes);
                if self.kept.iter().any(|kept| kept.plugged_boulders == plugged_boulders && kept.cost <= goal.cost) {
                    continue;
                }
                let solution = self.replay(&pushes).expect("the search only makes legal pushes");
                self.keep_if_distinct(solution, events);
            }
            self.workers[index].goals = goals;
        }
    }

    fn keep_if_distinct(&mut self, solution: Solution, events: &mut dyn Events) {
        let same_plugs = self.kept.iter().position(|kept| kept.plugged_boulders == solution.plugged_boulders);
        match same_plugs {
            Some(index) if self.kept[index].cost <= solution.cost => return,
            Some(index) => self.kept[index] = solution,
            None => self.kept.push(solution),
        }
        events.improved(&self.outcome(true));
    }

    /// The pushes that lead from the start to a stored position
    fn pushes_to(&self, position_number: u32) -> Vec<Push> {
        let mut occupied = vec![0u8; self.board.size];
        let mut pushes = Vec::new();
        let mut child = position_number;
        loop {
            let (worker, slot) = self.shared.worker_and_slot(child);
            let parent = self.workers[worker].table.parent(slot);
            if parent == NO_PARENT {
                break;
            }
            pushes.push(self.push_between(parent, child, &mut occupied));
            child = parent;
        }
        pushes.reverse();
        pushes
    }

    /// The push that turns one stored position into another. `occupied` is a grid of zeros.
    fn push_between(&self, parent: u32, child: u32, occupied: &mut [u8]) -> Push {
        let (parent_worker, parent_slot) = self.shared.worker_and_slot(parent);
        let (child_worker, child_slot) = self.shared.worker_and_slot(child);
        let mut parent_boulders = Vec::new();
        let mut child_boulders = Vec::new();
        let packing = &self.shared.packing;
        let (parent_traps, _) = packing.unpack(self.workers[parent_worker].table.key(parent_slot), &mut parent_boulders);
        let (child_traps, _) = packing.unpack(self.workers[child_worker].table.key(child_slot), &mut child_boulders);
        let moved = first_missing(&parent_boulders, &child_boulders);
        let from = parent_boulders[moved];
        for &cell in &parent_boulders {
            occupied[cell] += 1;
        }
        let direction = (0..4).find(|&direction| {
            let Some(outcome) = self.board.push(occupied, parent_traps, from, direction) else { return false };
            let mut pushed_boulders = parent_boulders.clone();
            move_boulder(&mut pushed_boulders, moved, outcome.rested_at);
            outcome.open_traps == child_traps && pushed_boulders == child_boulders
        });
        for &cell in &parent_boulders {
            occupied[cell] = 0;
        }
        (from, direction.expect("a stored position is one push from its parent"))
    }

    /// Every square within `vicinity` squares, diagonals included, of where a kept solution's boulder stands at any time
    fn squares_near_solutions(&self, vicinity: usize) -> Vec<bool> {
        let board = self.board;
        let mut near = vec![false; board.size];
        for solution in &self.kept {
            let mut position = self.start.clone();
            let mut occupied = vec![0u8; board.size];
            for &cell in &position.boulders {
                near[cell] = true;
            }
            for &(from, direction) in &solution.pushes {
                position.occupy(&mut occupied);
                let outcome = board.push(&occupied, position.open_traps, from, direction).expect("a kept solution's pushes are legal");
                position.vacate(&mut occupied);
                if let Some(rested_at) = outcome.rested_at {
                    near[rested_at] = true;
                }
                position = position.after_push(from, &outcome);
            }
        }
        let width = board.width as isize;
        for _ in 0..vicinity {
            let marked: Vec<Cell> = (0..board.size).filter(|&cell| near[cell]).collect();
            for cell in marked {
                for offset in [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1] {
                    near[cell.wrapping_add_signed(offset)] = true;
                }
            }
        }
        near
    }

    /// Starting squares of the boulders these pushes drop into a pit or hole, as "x,y", sorted
    fn plugged_boulders(&self, pushes: &[Push]) -> Vec<String> {
        let board = self.board;
        let mut occupied = vec![0u8; board.size];
        self.start.occupy(&mut occupied);
        let mut open_traps = self.start.open_traps;
        // Each boulder's square now and at the start
        let mut origins: Vec<(Cell, Cell)> = self.start.boulders.iter().map(|&cell| (cell, cell)).collect();
        let mut plugged_boulders = Vec::new();
        for &(from, direction) in pushes {
            let outcome = board.push(&occupied, open_traps, from, direction).expect("the pushes are legal");
            let moved = origins.iter().position(|&(cell, _)| cell == from).expect("a boulder stands on the pushed square");
            occupied[from] -= 1;
            match outcome.rested_at {
                Some(rested_at) => {
                    occupied[rested_at] += 1;
                    origins[moved].0 = rested_at;
                }
                None => {
                    let (_, origin) = origins.remove(moved);
                    plugged_boulders.push(format!("{},{}", board.x(origin), board.y(origin)));
                }
            }
            open_traps = outcome.open_traps;
        }
        plugged_boulders.sort();
        plugged_boulders
    }

    /// Plays the pushes from the start. None when one is illegal or pits and holes are left open.
    fn replay(&self, pushes: &[Push]) -> Option<Solution> {
        let board = self.board;
        let mut occupied = vec![0u8; board.size];
        let mut walk = Walk::new(board);
        let mut position = self.start.clone();
        let mut move_count = 0;
        for &(from, direction) in pushes {
            position.occupy(&mut occupied);
            board.walk_distances(position.hero, position.open_traps, &occupied, &mut walk);
            let behind = from.wrapping_add_signed(-board.steps[direction]);
            let legal = occupied[from] > 0 && walk.reaches(behind);
            let outcome = if legal { board.push(&occupied, position.open_traps, from, direction) } else { None };
            position.vacate(&mut occupied);
            let outcome = outcome?;
            move_count += walk.distances[behind] as u32 + u32::from(!outcome.hero_stayed);
            position = position.after_push(from, &outcome);
        }
        if position.open_traps != 0 {
            return None;
        }
        let cost = match self.options.objective {
            Objective::Pushes => pushes.len() as u32,
            Objective::Moves => move_count,
        };
        Some(Solution { pushes: pushes.to_vec(), move_count, plugged_boulders: self.plugged_boulders(pushes), cost })
    }
}

/// Where the sorted list `before` holds a square that the sorted list `after` lacks
fn first_missing(before: &[Cell], after: &[Cell]) -> usize {
    let mut after_index = 0;
    for (index, &cell) in before.iter().enumerate() {
        while after_index < after.len() && after[after_index] < cell {
            after_index += 1;
        }
        if after.get(after_index) != Some(&cell) {
            return index;
        }
        after_index += 1;
    }
    panic!("the lists hold the same squares");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::oracle::{explore, random_level, Random};

    struct Quiet;

    impl Events for Quiet {
        fn seed_replayed(&mut self, _accepted: bool, _cost: u32) {}
        fn improved(&mut self, _outcome: &Outcome) {}
        fn progress(&mut self, _phase: Phase, _expanded: u64, _stored: usize, _bound: u32) {}
    }

    fn fewest_pushes(board: &Board, level: &Level, threads: usize, detect_stuck: bool) -> Option<u32> {
        let options = Options {
            objective: Objective::Pushes,
            solution_count: 1,
            time_limit: Duration::from_secs(60),
            detect_stuck,
            phases: vec![Phase { weight: 1.0, vicinity: None }],
            memory_bytes: 8 << 20,
            threads,
        };
        let mut search = Search::new(board, level, options).expect("a sketch fits the key");
        let outcome = search.run(&mut Quiet);
        assert!(!outcome.timed_out);
        let best = outcome.solutions.first().map(|solution| solution.pushes.len() as u32);
        if let Some(best) = best {
            assert_eq!(outcome.lower_bound, best);
        }
        best
    }

    #[test]
    fn stops_a_phase_before_its_memory_passes_the_budget() {
        let levels: Vec<Level> = serde_json::from_str(include_str!("../../src/game/levels.json")).expect("the level file parses");
        let level = levels.iter().find(|level| level.id == "4a").expect("the level file has 4a");
        let board = Board::new(level).expect("4a has few traps");
        let memory_bytes = 16 << 20;
        let options = Options {
            objective: Objective::Pushes,
            solution_count: 1,
            time_limit: Duration::from_secs(120),
            detect_stuck: true,
            phases: vec![Phase { weight: 1.0, vicinity: None }],
            memory_bytes,
            threads: 3,
        };
        let mut search = Search::new(&board, level, options).expect("4a fits the key");
        let outcome = search.run(&mut Quiet);
        assert!(outcome.timed_out);
        // A round in progress finishes before the budget is checked
        assert!(search.bytes_held() <= memory_bytes + memory_bytes / 8, "held {} of {memory_bytes}", search.bytes_held());
    }

    #[test]
    fn finds_the_fewest_pushes_on_random_levels_with_one_thread_and_with_several() {
        let mut random = Random::new(4);
        let mut solvable = 0;
        for _ in 0..300 {
            let level = random_level(&mut random);
            let board = Board::new(&level).expect("a sketch has few traps");
            let Some(explored) = explore(&board, &level, 200_000) else { continue };
            let exact = explored.pushes_left[0];
            solvable += usize::from(exact.is_some());
            assert_eq!(fewest_pushes(&board, &level, 1, true), exact, "one thread on {:?}", level.rows);
            assert_eq!(fewest_pushes(&board, &level, 3, true), exact, "three threads on {:?}", level.rows);
            assert_eq!(fewest_pushes(&board, &level, 1, false), exact, "no stuck detection on {:?}", level.rows);
        }
        assert!(solvable > 50, "only {solvable} levels could be solved, too few to trust the check");
    }
}
