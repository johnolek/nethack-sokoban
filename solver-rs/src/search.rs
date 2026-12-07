//! Searches for the fewest pushes or moves that fill every pit and hole.
//! Each phase is an A* search that trusts the lower bound `weight` times over.

use std::time::{Duration, Instant};

use crate::board::{Board, Cell, Walk};
use crate::bound::Bound;
use crate::level::Level;
use crate::open_list::OpenList;
use crate::position::Position;
use crate::table::{Lookup, Table, NO_PARENT};

const NO_BOULDER: u8 = u8::MAX;
const NO_COST: u32 = u32::MAX;
const EXPANSIONS_BETWEEN_CLOCK_CHECKS: u64 = 1 << 14;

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
    pub memory_bytes: usize,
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
    /// True when the phase, run to the end, leaves no better solution unfound
    fn is_exhaustive(&self) -> bool {
        self.weight == 1.0 && self.vicinity.is_none()
    }

    fn proves_lower_bound(&self, objective: Objective) -> bool {
        self.is_exhaustive() && objective == Objective::Pushes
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
    /// The search stopped early. Better solutions may exist.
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

/// Turns a position into a table key: each boulder's floor number in order, the open traps, the hero's floor number
struct Packing {
    floor_number: Vec<u8>,
    floor_cells: Vec<Cell>,
    boulder_count: usize,
    trap_bytes: usize,
}

impl Packing {
    fn new(board: &Board, boulder_count: usize) -> Result<Packing, String> {
        let floor_cells: Vec<Cell> = (0..board.size).filter(|&cell| !board.solid[cell] && !board.door[cell]).collect();
        if floor_cells.len() > NO_BOULDER as usize {
            return Err(format!("{} floor squares do not fit a one-byte square number", floor_cells.len()));
        }
        let mut floor_number = vec![NO_BOULDER; board.size];
        for (number, &cell) in floor_cells.iter().enumerate() {
            floor_number[cell] = number as u8;
        }
        let trap_bytes = (board.all_traps.count_ones() as usize).div_ceil(8);
        Ok(Packing { floor_number, floor_cells, boulder_count, trap_bytes })
    }

    fn key_bytes(&self) -> usize {
        self.boulder_count + self.trap_bytes + 1
    }

    fn pack(&self, boulders: &[Cell], open_traps: u32, hero: Cell, key: &mut [u8]) {
        for (index, byte) in key[..self.boulder_count].iter_mut().enumerate() {
            *byte = boulders.get(index).map_or(NO_BOULDER, |&cell| self.floor_number[cell]);
        }
        let traps = &open_traps.to_le_bytes()[..self.trap_bytes];
        key[self.boulder_count..self.boulder_count + self.trap_bytes].copy_from_slice(traps);
        key[self.boulder_count + self.trap_bytes] = self.floor_number[hero];
    }

    fn unpack(&self, key: &[u8], boulders: &mut Vec<Cell>) -> (u32, Cell) {
        boulders.clear();
        for &number in &key[..self.boulder_count] {
            if number != NO_BOULDER {
                boulders.push(self.floor_cells[number as usize]);
            }
        }
        let mut traps = [0u8; 4];
        traps[..self.trap_bytes].copy_from_slice(&key[self.boulder_count..self.boulder_count + self.trap_bytes]);
        let hero = self.floor_cells[key[self.boulder_count + self.trap_bytes] as usize];
        (u32::from_le_bytes(traps), hero)
    }
}

pub struct Search<'a> {
    board: &'a Board,
    options: Options,
    start: Position,
    packing: Packing,
    table: Table,
    open: OpenList,
    bound: Bound<'a>,
    /// The best solution for each set of plugged boulders, kept across phases
    kept: Vec<Solution>,
    expanded: u64,
    phase: Phase,
    /// The phase's weight, doubled so 1.5 stays a whole number
    doubled_weight: usize,
    /// Where the phase lets a boulder rest. Empty when it may rest anywhere.
    may_rest: Vec<bool>,
    /// A path must cost less than this to be worth following
    cost_to_beat: u32,
    /// No solution costs fewer pushes than this. It only rises.
    lower_bound: u32,
    /// The lowest cost plus bound among positions the full table turned away in this phase
    lowest_turned_away: u32,
    occupied: Vec<u8>,
    walk: Walk,
    child_walk: Walk,
    boulders: Vec<Cell>,
    child_boulders: Vec<Cell>,
    key: Vec<u8>,
}

impl<'a> Search<'a> {
    pub fn new(board: &'a Board, level: &Level, options: Options) -> Result<Search<'a>, String> {
        let start = Position::start(board, level);
        let packing = Packing::new(board, start.boulders.len())?;
        let table = Table::new(packing.key_bytes(), options.memory_bytes);
        let key = vec![0u8; packing.key_bytes()];
        Ok(Search {
            board,
            options,
            start,
            packing,
            table,
            open: OpenList::new(),
            bound: Bound::new(board),
            kept: Vec::new(),
            expanded: 0,
            phase: Phase { weight: 1.0, vicinity: None },
            doubled_weight: 2,
            may_rest: Vec::new(),
            cost_to_beat: NO_COST,
            lower_bound: 0,
            lowest_turned_away: NO_COST,
            occupied: vec![0; board.size],
            walk: Walk::new(board),
            child_walk: Walk::new(board),
            boulders: Vec::new(),
            child_boulders: Vec::new(),
            key,
        })
    }

    pub fn bytes_per_position(&self) -> usize {
        self.table.record_bytes()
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
            if phase.is_exhaustive() {
                timed_out = !end.exhausted;
            }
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
    /// The last phase only has to prove the best one.
    fn refresh_cost_to_beat(&mut self) {
        if self.phase.weight == 1.0 {
            self.cost_to_beat = self.best_cost();
            return;
        }
        let mut costs: Vec<u32> = self.kept.iter().map(|solution| solution.cost).collect();
        costs.sort_unstable();
        self.cost_to_beat = costs.get(self.options.solution_count - 1).copied().unwrap_or(NO_COST);
    }

    fn priority(&self, cost: u32, bound: u32) -> usize {
        2 * cost as usize + self.doubled_weight * bound as usize
    }

    fn run_phase(&mut self, phase: Phase, deadline: Instant, events: &mut dyn Events) -> PhaseEnd {
        self.phase = phase;
        self.doubled_weight = (phase.weight * 2.0).round() as usize;
        self.may_rest = phase.vicinity.map_or(Vec::new(), |vicinity| self.squares_near_solutions(vicinity));
        self.refresh_cost_to_beat();
        self.table.clear();
        self.open.clear();
        self.lowest_turned_away = NO_COST;
        self.store_start();
        while let Some((priority, slot)) = self.open.pop() {
            if !self.is_live(priority, slot) {
                continue;
            }
            let lowest_bound = self.table.cost(slot) as u32 + self.table.bound(slot) as u32;
            if lowest_bound >= self.cost_to_beat {
                // At weight 1 the open list is in this order, so nothing left can pay off either
                if phase.weight == 1.0 {
                    break;
                }
                continue;
            }
            if phase.proves_lower_bound(self.options.objective) && lowest_bound > self.lower_bound {
                self.lower_bound = lowest_bound;
                events.improved(&self.outcome(true));
            }
            if self.expanded % EXPANSIONS_BETWEEN_CLOCK_CHECKS == 0 {
                events.progress(phase, self.expanded, self.table.stored(), lowest_bound);
                if Instant::now() > deadline {
                    self.open.push(priority, slot);
                    return PhaseEnd { exhausted: false, lowest_bound: self.lowest_open_bound() };
                }
            }
            self.table.mark_expanded(slot);
            self.expanded += 1;
            self.expand(slot, events);
            if self.lowest_turned_away != NO_COST {
                return PhaseEnd { exhausted: false, lowest_bound: self.lowest_open_bound().min(self.lowest_turned_away) };
            }
        }
        let best = self.best_cost();
        // With nothing left to search and no solution, the level cannot be solved and no bound says more
        let lowest_bound = if best == NO_COST { self.lower_bound } else { best };
        PhaseEnd { exhausted: true, lowest_bound }
    }

    /// An open-list entry is out of date once its position was expanded or reached more cheaply
    fn is_live(&self, priority: usize, slot: u32) -> bool {
        !self.table.is_expanded(slot) && self.priority(self.table.cost(slot) as u32, self.table.bound(slot) as u32) == priority
    }

    /// The smallest cost plus bound among positions still waiting: no solution still to be found costs less.
    /// Only the weight 1 phase reads it, where a priority is twice that sum.
    fn lowest_open_bound(&self) -> u32 {
        let lowest = self.open.lowest_live(|priority, slot| self.is_live(priority, slot));
        lowest.map_or(self.best_cost(), |priority| (priority / 2) as u32)
    }

    fn store_start(&mut self) {
        let start = self.start.clone();
        if start.open_traps == 0 {
            return;
        }
        start.occupy(&mut self.occupied);
        self.child_boulders.clone_from(&start.boulders);
        self.store(NO_PARENT, start.open_traps, start.hero, 0);
        start.vacate(&mut self.occupied);
    }

    fn expand(&mut self, slot: u32, events: &mut dyn Events) {
        let cost = self.table.cost(slot) as u32;
        let mut boulders = std::mem::take(&mut self.boulders);
        let (open_traps, hero) = self.packing.unpack(self.table.key(slot), &mut boulders);
        for &cell in &boulders {
            self.occupied[cell] += 1;
        }
        self.board.walk_distances(hero, open_traps, &self.occupied, &mut self.walk);
        for (index, &from) in boulders.iter().enumerate() {
            // A pile lists its square once per boulder
            if index > 0 && boulders[index - 1] == from {
                continue;
            }
            for direction in 0..4 {
                let behind = from.wrapping_add_signed(-self.board.steps[direction]);
                if !self.walk.reaches(behind) {
                    continue;
                }
                let Some(outcome) = self.board.push(&self.occupied, open_traps, from, direction) else { continue };
                if !self.may_rest.is_empty() && outcome.rested_at.is_some_and(|rested_at| !self.may_rest[rested_at]) {
                    continue;
                }
                let step_cost = match self.options.objective {
                    Objective::Pushes => 1,
                    Objective::Moves => self.walk.distances[behind] as u32 + u32::from(!outcome.hero_stayed),
                };
                if outcome.open_traps == 0 {
                    if cost + step_cost < self.cost_to_beat {
                        self.keep_solution_through(slot, (from, direction), cost + step_cost, events);
                    }
                    continue;
                }
                self.child_boulders.clone_from(&boulders);
                move_boulder(&mut self.child_boulders, index, outcome.rested_at);
                self.occupied[from] -= 1;
                if let Some(rested_at) = outcome.rested_at {
                    self.occupied[rested_at] += 1;
                }
                self.store(slot, outcome.open_traps, outcome.hero, cost + step_cost);
                if let Some(rested_at) = outcome.rested_at {
                    self.occupied[rested_at] -= 1;
                }
                self.occupied[from] += 1;
            }
        }
        for &cell in &boulders {
            self.occupied[cell] = 0;
        }
        self.boulders = boulders;
    }

    /// Stores the position in `child_boulders`, which `occupied` must match, unless it is known as cheap or cannot pay off
    fn store(&mut self, parent: u32, open_traps: u32, hero: Cell, cost: u32) {
        let key_hero = match self.options.objective {
            // Pushes cost the same from anywhere the hero can walk to, so one square stands for the area
            Objective::Pushes => {
                self.board.walk_distances(hero, open_traps, &self.occupied, &mut self.child_walk);
                self.child_walk.representative()
            }
            Objective::Moves => hero,
        };
        self.packing.pack(&self.child_boulders, open_traps, key_hero, &mut self.key);
        match self.table.lookup(&self.key) {
            Lookup::Found(slot) => {
                let bound = self.table.bound(slot) as u32;
                if self.table.cost(slot) as u32 <= cost || cost + bound >= self.cost_to_beat {
                    return;
                }
                self.table.set_path(slot, parent, cost as u16);
                self.open.push(self.priority(cost, bound), slot);
            }
            Lookup::Vacant(slot) => {
                let detect_stuck = self.options.detect_stuck;
                let left = self.bound.pushes_left(&self.child_boulders, open_traps, &self.occupied, detect_stuck);
                if left.is_none() && detect_stuck {
                    return;
                }
                let bound = left.map_or(0, |pushes| self.bound_for(pushes, open_traps));
                if cost + bound >= self.cost_to_beat {
                    return;
                }
                if self.table.is_full() {
                    self.lowest_turned_away = self.lowest_turned_away.min(cost + bound);
                    return;
                }
                self.table.insert(slot, &self.key, parent, cost as u16, bound as u16);
                self.open.push(self.priority(cost, bound), slot);
            }
        }
    }

    /// Pushes out of a pile cost no step, so the moves bound allows each needed boulder one free push.
    /// That is not proven to never overestimate, so moves results claim no lower bound.
    fn bound_for(&self, pushes_left: u32, open_traps: u32) -> u32 {
        match self.options.objective {
            Objective::Pushes => pushes_left,
            Objective::Moves => pushes_left.saturating_sub(open_traps.count_ones()),
        }
    }

    /// `cost` is what the solution through `slot` and then `last_push` costs
    fn keep_solution_through(&mut self, slot: u32, last_push: Push, cost: u32, events: &mut dyn Events) {
        let mut pushes = self.pushes_to(slot);
        pushes.push(last_push);
        // A search that reaches the goal reaches it thousands of ways. Most plug the same boulders at no less cost.
        let plugged_boulders = self.plugged_boulders(&pushes);
        if self.kept.iter().any(|kept| kept.plugged_boulders == plugged_boulders && kept.cost <= cost) {
            return;
        }
        let solution = self.replay(&pushes).expect("the search only makes legal pushes");
        self.keep_if_distinct(solution, events);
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

    fn keep_if_distinct(&mut self, solution: Solution, events: &mut dyn Events) {
        let same_plugs = self.kept.iter().position(|kept| kept.plugged_boulders == solution.plugged_boulders);
        match same_plugs {
            Some(index) if self.kept[index].cost <= solution.cost => return,
            Some(index) => self.kept[index] = solution,
            None => self.kept.push(solution),
        }
        self.refresh_cost_to_beat();
        events.improved(&self.outcome(true));
    }

    /// The pushes that lead from the start to a stored position
    fn pushes_to(&self, slot: u32) -> Vec<Push> {
        let mut occupied = vec![0u8; self.board.size];
        let mut pushes = Vec::new();
        let mut child = slot;
        while self.table.parent(child) != NO_PARENT {
            let parent = self.table.parent(child);
            pushes.push(self.push_between(parent, child, &mut occupied));
            child = parent;
        }
        pushes.reverse();
        pushes
    }

    /// The push that turns one stored position into another. `occupied` is a grid of zeros.
    fn push_between(&self, parent: u32, child: u32, occupied: &mut [u8]) -> Push {
        let mut parent_boulders = Vec::new();
        let mut child_boulders = Vec::new();
        let (parent_traps, _) = self.packing.unpack(self.table.key(parent), &mut parent_boulders);
        let (child_traps, _) = self.packing.unpack(self.table.key(child), &mut child_boulders);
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

    /// Plays the pushes from the start. None when one is illegal or pits and holes are left open.
    fn replay(&self, pushes: &[Push]) -> Option<Solution> {
        let board = self.board;
        // The search's own grids hold the position being expanded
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

/// Takes the boulder at `index` off the sorted list and, unless it plugged a trap, puts it where it rested
fn move_boulder(boulders: &mut Vec<Cell>, index: usize, rested_at: Option<Cell>) {
    boulders.remove(index);
    if let Some(rested_at) = rested_at {
        let sorted_place = boulders.partition_point(|&cell| cell < rested_at);
        boulders.insert(sorted_place, rested_at);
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
