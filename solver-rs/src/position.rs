use crate::board::{Board, Cell, PushOutcome};
use crate::level::Level;

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct Position {
    /// Boulder squares, sorted. A square appears once per boulder piled on it.
    pub boulders: Vec<Cell>,
    pub open_traps: u32,
    pub hero: Cell,
}

impl Position {
    pub fn start(board: &Board, level: &Level) -> Position {
        let mut boulders: Vec<Cell> = level.boulders.iter().map(|&[x, y]| board.cell(x, y)).collect();
        boulders.sort_unstable();
        Position { boulders, open_traps: board.all_traps, hero: board.cell(level.start[0], level.start[1]) }
    }

    /// Counts the boulders onto a grid of zeros
    pub fn occupy(&self, occupied: &mut [u8]) {
        for &cell in &self.boulders {
            occupied[cell] += 1;
        }
    }

    pub fn vacate(&self, occupied: &mut [u8]) {
        for &cell in &self.boulders {
            occupied[cell] = 0;
        }
    }

    pub fn after_push(&self, from: Cell, outcome: &PushOutcome) -> Position {
        let mut boulders = self.boulders.clone();
        let moved = boulders.iter().position(|&cell| cell == from).expect("a boulder stands on the pushed square");
        boulders.remove(moved);
        if let Some(rested_at) = outcome.rested_at {
            let sorted_place = boulders.partition_point(|&cell| cell < rested_at);
            boulders.insert(sorted_place, rested_at);
        }
        Position { boulders, open_traps: outcome.open_traps, hero: outcome.hero }
    }
}
