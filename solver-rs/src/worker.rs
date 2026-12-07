//! One thread's share of the search. A position belongs to the worker its hash picks.
//! A worker expands its own positions and mails each position they lead to its owner.

use crate::board::{Board, Cell, Walk};
use crate::bound::Bound;
use crate::open_list::OpenList;
use crate::packing::Packing;
use crate::search::{Objective, Push};
use crate::table::{hash, Lookup, Table};

pub const NO_COST: u32 = u32::MAX;
const PARENT_BYTES: usize = 4;
const COST_BYTES: usize = 2;
/// A round is short so that a better solution or a full table reaches every worker soon
pub const MOST_EXPANSIONS_IN_A_ROUND: u64 = 2048;

/// What every worker reads while a phase runs
pub struct Shared<'a> {
    pub board: &'a Board,
    pub packing: Packing,
    pub objective: Objective,
    pub detect_stuck: bool,
    pub worker_count: usize,
    pub slots_per_worker: usize,
}

impl Shared<'_> {
    pub fn owner(&self, key: &[u8]) -> usize {
        // A table places a key by the top bits of its hash. Rotating it makes the owner depend on other bits.
        ((hash(key).rotate_left(32) as u128 * self.worker_count as u128) >> 64) as usize
    }

    /// A slot's number across all workers' tables. A position names its parent by it.
    pub fn position_number(&self, worker: usize, slot: u32) -> u32 {
        (worker * self.slots_per_worker) as u32 + slot
    }

    pub fn worker_and_slot(&self, position_number: u32) -> (usize, u32) {
        let worker = position_number as usize / self.slots_per_worker;
        (worker, (position_number as usize % self.slots_per_worker) as u32)
    }
}

/// What one round of expanding asks of every worker
#[derive(Clone, Copy)]
pub struct Round<'a> {
    /// The phase's weight, doubled so 1.5 stays a whole number
    pub doubled_weight: usize,
    /// Where the phase lets a boulder rest. Empty when it may rest anywhere.
    pub may_rest: &'a [bool],
    /// A path must cost less than this to be worth following
    pub cost_to_beat: u32,
    /// Only positions with a priority up to this one are expanded
    pub layer: usize,
    pub most_expansions: u64,
}

/// A push that solves the level from a stored position
pub struct Goal {
    pub parent: u32,
    pub last_push: Push,
    pub cost: u32,
}

pub struct Worker<'a> {
    index: usize,
    pub table: Table,
    open: OpenList,
    bound: Bound<'a>,
    /// Mail for each worker: the position's key, its parent's number and its cost
    pub outboxes: Vec<Vec<u8>>,
    pub goals: Vec<Goal>,
    /// Positions expanded in the latest round
    pub expanded: u64,
    /// The lowest cost plus bound among positions the full table turned away
    pub lowest_turned_away: u32,
    occupied: Vec<u8>,
    walk: Walk,
    child_walk: Walk,
    boulders: Vec<Cell>,
    child_boulders: Vec<Cell>,
    key: Vec<u8>,
    /// The boulders of a position whose bound is being worked out, and a grid for them
    judged_boulders: Vec<Cell>,
    judged_occupied: Vec<u8>,
}

impl<'a> Worker<'a> {
    pub fn new(board: &'a Board, index: usize, worker_count: usize, table: Table, key_bytes: usize) -> Worker<'a> {
        Worker {
            index,
            table,
            open: OpenList::new(),
            bound: Bound::new(board),
            outboxes: vec![Vec::new(); worker_count],
            goals: Vec::new(),
            expanded: 0,
            lowest_turned_away: NO_COST,
            occupied: vec![0; board.size],
            walk: Walk::new(board),
            child_walk: Walk::new(board),
            boulders: Vec::new(),
            child_boulders: Vec::new(),
            key: vec![0; key_bytes],
            judged_boulders: Vec::new(),
            judged_occupied: vec![0; board.size],
        }
    }

    pub fn start_phase(&mut self) {
        self.table.clear();
        self.open.clear();
        self.lowest_turned_away = NO_COST;
    }

    pub fn lowest_open_priority(&mut self) -> Option<usize> {
        self.open.lowest_priority()
    }

    /// The memory this worker holds: its table, its waiting list and the mail it wrote
    pub fn bytes(&self) -> usize {
        let mail: usize = self.outboxes.iter().map(Vec::capacity).sum();
        self.table.bytes() + self.open.bytes() + mail
    }

    /// Stores the mail in `inbox`, then expands waiting positions up to the round's layer
    pub fn run_round(&mut self, shared: &Shared, round: &Round, inbox: &[Vec<u8>]) {
        self.expanded = 0;
        self.goals.clear();
        for outbox in &mut self.outboxes {
            outbox.clear();
        }
        let key_bytes = shared.packing.key_bytes();
        for mail in inbox {
            for message in mail.chunks_exact(key_bytes + PARENT_BYTES + COST_BYTES) {
                let (key, path) = message.split_at(key_bytes);
                let parent = u32::from_le_bytes(path[..PARENT_BYTES].try_into().expect("four parent bytes"));
                let cost = u16::from_le_bytes(path[PARENT_BYTES..].try_into().expect("two cost bytes"));
                self.store(shared, round, key, parent, cost as u32);
            }
        }
        while self.expanded < round.most_expansions && self.lowest_turned_away == NO_COST {
            let Some((priority, slot)) = self.open.pop(round.layer) else { break };
            let cost = self.table.cost(slot) as u32;
            let bound = self.table.bound(slot) as u32;
            // An entry is out of date once its position was expanded or reached more cheaply
            if self.table.is_expanded(slot) || priority_of(round, cost, bound) != priority {
                continue;
            }
            if cost + bound >= round.cost_to_beat {
                continue;
            }
            self.table.mark_expanded(slot);
            self.expanded += 1;
            self.expand(shared, round, slot);
        }
    }

    fn expand(&mut self, shared: &Shared, round: &Round, slot: u32) {
        let board = shared.board;
        let cost = self.table.cost(slot) as u32;
        let number = shared.position_number(self.index, slot);
        let mut boulders = std::mem::take(&mut self.boulders);
        let mut key = std::mem::take(&mut self.key);
        let (open_traps, hero) = shared.packing.unpack(self.table.key(slot), &mut boulders);
        for &cell in &boulders {
            self.occupied[cell] += 1;
        }
        board.walk_distances(hero, open_traps, &self.occupied, &mut self.walk);
        for (index, &from) in boulders.iter().enumerate() {
            // A pile lists its square once per boulder
            if index > 0 && boulders[index - 1] == from {
                continue;
            }
            for direction in 0..4 {
                let behind = from.wrapping_add_signed(-board.steps[direction]);
                if !self.walk.reaches(behind) {
                    continue;
                }
                let Some(outcome) = board.push(&self.occupied, open_traps, from, direction) else { continue };
                if !round.may_rest.is_empty() && outcome.rested_at.is_some_and(|rested_at| !round.may_rest[rested_at]) {
                    continue;
                }
                let step_cost = match shared.objective {
                    Objective::Pushes => 1,
                    Objective::Moves => self.walk.distances[behind] as u32 + u32::from(!outcome.hero_stayed),
                };
                let child_cost = cost + step_cost;
                if child_cost >= round.cost_to_beat {
                    continue;
                }
                if outcome.open_traps == 0 {
                    self.goals.push(Goal { parent: number, last_push: (from, direction), cost: child_cost });
                    continue;
                }
                self.child_boulders.clone_from(&boulders);
                move_boulder(&mut self.child_boulders, index, outcome.rested_at);
                let key_hero = match shared.objective {
                    // Pushes cost the same from anywhere the hero can walk to, so one square stands for the area
                    Objective::Pushes => {
                        self.occupied[from] -= 1;
                        if let Some(rested_at) = outcome.rested_at {
                            self.occupied[rested_at] += 1;
                        }
                        board.walk_distances(outcome.hero, outcome.open_traps, &self.occupied, &mut self.child_walk);
                        if let Some(rested_at) = outcome.rested_at {
                            self.occupied[rested_at] -= 1;
                        }
                        self.occupied[from] += 1;
                        self.child_walk.representative()
                    }
                    Objective::Moves => outcome.hero,
                };
                shared.packing.pack(&self.child_boulders, outcome.open_traps, key_hero, &mut key);
                let owner = shared.owner(&key);
                if owner == self.index {
                    self.store(shared, round, &key, number, child_cost);
                } else {
                    let outbox = &mut self.outboxes[owner];
                    outbox.extend_from_slice(&key);
                    outbox.extend_from_slice(&number.to_le_bytes());
                    outbox.extend_from_slice(&(child_cost as u16).to_le_bytes());
                }
            }
        }
        for &cell in &boulders {
            self.occupied[cell] = 0;
        }
        self.boulders = boulders;
        self.key = key;
    }

    /// Stores a position this worker owns, unless it is known as cheap or cannot pay off
    pub fn store(&mut self, shared: &Shared, round: &Round, key: &[u8], parent: u32, cost: u32) {
        match self.table.lookup(key) {
            Lookup::Found(slot) => {
                let bound = self.table.bound(slot) as u32;
                if self.table.cost(slot) as u32 <= cost || cost + bound >= round.cost_to_beat {
                    return;
                }
                self.table.set_path(slot, parent, cost as u16);
                self.open.push(priority_of(round, cost, bound), slot);
            }
            Lookup::Vacant(slot) => {
                let (open_traps, _) = shared.packing.unpack(key, &mut self.judged_boulders);
                for &cell in &self.judged_boulders {
                    self.judged_occupied[cell] += 1;
                }
                let left = self.bound.pushes_left(&self.judged_boulders, open_traps, &self.judged_occupied, shared.detect_stuck);
                for &cell in &self.judged_boulders {
                    self.judged_occupied[cell] = 0;
                }
                if left.is_none() && shared.detect_stuck {
                    return;
                }
                let bound = left.map_or(0, |pushes| bound_for(shared.objective, pushes, open_traps));
                if cost + bound >= round.cost_to_beat {
                    return;
                }
                if self.table.is_full() {
                    self.lowest_turned_away = self.lowest_turned_away.min(cost + bound);
                    return;
                }
                self.table.insert(slot, key, parent, cost as u16, bound as u16);
                self.open.push(priority_of(round, cost, bound), slot);
            }
        }
    }
}

fn priority_of(round: &Round, cost: u32, bound: u32) -> usize {
    2 * cost as usize + round.doubled_weight * bound as usize
}

/// Pushes out of a pile cost no step, so the moves bound allows each needed boulder one free push.
/// That is not proven to never overestimate, so moves results claim no lower bound.
fn bound_for(objective: Objective, pushes_left: u32, open_traps: u32) -> u32 {
    match objective {
        Objective::Pushes => pushes_left,
        Objective::Moves => pushes_left.saturating_sub(open_traps.count_ones()),
    }
}

/// Takes the boulder at `index` off the sorted list and, unless it plugged a trap, puts it where it rested
pub fn move_boulder(boulders: &mut Vec<Cell>, index: usize, rested_at: Option<Cell>) {
    boulders.remove(index);
    if let Some(rested_at) = rested_at {
        let sorted_place = boulders.partition_point(|&cell| cell < rested_at);
        boulders.insert(sorted_place, rested_at);
    }
}
