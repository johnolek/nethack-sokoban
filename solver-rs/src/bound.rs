//! A lower bound on the pushes left: each open pit or hole needs its own boulder, and a boulder
//! needs at least as many pushes as it would alone on the board.

use std::collections::HashMap;

use crate::board::{Board, Cell, UNREACHABLE};

pub struct Bound<'a> {
    lone_distances_by_open_traps: HashMap<u32, Vec<u16>>,
    costs: Vec<u16>,
    lone: LoneBoulder<'a>,
}

struct LoneBoulder<'a> {
    board: &'a Board,
    no_boulders: Vec<u8>,
    checking: Vec<Cell>,
}

impl<'a> Bound<'a> {
    pub fn new(board: &'a Board) -> Bound<'a> {
        let lone = LoneBoulder { board, no_boulders: vec![0; board.size], checking: Vec::new() };
        Bound { lone_distances_by_open_traps: HashMap::new(), costs: Vec::new(), lone }
    }

    /// At least this many pushes are left, or None when too few boulders can still plug anything.
    /// With `detect_stuck` off, only boulders on squares with no way to a trap count as lost.
    pub fn pushes_left(&mut self, boulders: &[Cell], open_traps: u32, occupied: &[u8], detect_stuck: bool) -> Option<u32> {
        let needed = open_traps.count_ones() as usize;
        if needed == 0 {
            return Some(0);
        }
        if !self.lone_distances_by_open_traps.contains_key(&open_traps) {
            let distances = self.lone.distances(open_traps);
            self.lone_distances_by_open_traps.insert(open_traps, distances);
        }
        let distances = &self.lone_distances_by_open_traps[&open_traps];
        self.costs.clear();
        for &cell in boulders {
            if distances[cell] == UNREACHABLE {
                continue;
            }
            if detect_stuck && !self.lone.can_still_plug(distances, open_traps, occupied, cell) {
                continue;
            }
            self.costs.push(distances[cell]);
        }
        if self.costs.len() < needed {
            return None;
        }
        self.costs.sort_unstable();
        Some(self.costs[..needed].iter().map(|&cost| cost as u32).sum())
    }
}

impl LoneBoulder<'_> {

    /// The fewest pushes to plug any open pit or hole with a lone boulder starting on each square.
    /// Never more than the boulder needs in the real game: replayed here, each of its real pushes is
    /// allowed, and it lands where it did or drops into a trap that was plugged by then.
    fn distances(&self, open_traps: u32) -> Vec<u16> {
        let board = self.board;
        let mut result = vec![UNREACHABLE; board.size];
        let mut seen = vec![UNREACHABLE; board.size];
        let mut queue: Vec<Cell> = Vec::with_capacity(board.size);
        for start in 0..board.size {
            if board.solid[start] || board.door[start] {
                continue;
            }
            seen.fill(UNREACHABLE);
            seen[start] = 0;
            queue.clear();
            queue.push(start);
            let mut head = 0;
            'search: while head < queue.len() {
                let cell = queue[head];
                head += 1;
                for direction in 0..4 {
                    let behind = cell.wrapping_add_signed(-board.steps[direction]);
                    if board.solid[behind] || board.door[behind] {
                        continue;
                    }
                    let Some(outcome) = board.push(&self.no_boulders, open_traps, cell, direction) else { continue };
                    let Some(rested_at) = outcome.rested_at else {
                        result[start] = seen[cell] + 1;
                        break 'search;
                    };
                    if seen[rested_at] == UNREACHABLE {
                        seen[rested_at] = seen[cell] + 1;
                        queue.push(rested_at);
                    }
                }
            }
        }
        result
    }

    /// False when the boulder on `cell` can never plug a trap.
    /// Its next push needs an axis with no wall or stuck boulder beside it, and lands where it would
    /// alone on the board. If every such landing has no way to a trap, the boulder is lost.
    fn can_still_plug(&mut self, distances: &[u16], open_traps: u32, occupied: &[u8], cell: Cell) -> bool {
        let board = self.board;
        for (stride, directions) in [(1, [0, 3]), (board.width, [1, 2])] {
            self.checking.clear();
            self.checking.push(cell);
            if self.is_held_on_axis(occupied, cell, stride) {
                continue;
            }
            for direction in directions {
                let Some(outcome) = board.push(&self.no_boulders, open_traps, cell, direction) else { continue };
                match outcome.rested_at {
                    None => return true,
                    Some(rested_at) if distances[rested_at] != UNREACHABLE => return true,
                    Some(_) => {}
                }
            }
        }
        false
    }

    /// A boulder that can never move again: on each axis a wall or another stuck boulder is beside it
    fn is_stuck(&mut self, occupied: &[u8], cell: Cell) -> bool {
        self.checking.push(cell);
        let stuck = self.is_held_on_axis(occupied, cell, 1) && self.is_held_on_axis(occupied, cell, self.board.width);
        self.checking.pop();
        stuck
    }

    fn is_held_on_axis(&mut self, occupied: &[u8], cell: Cell, stride: usize) -> bool {
        let board = self.board;
        let neighbors = [cell - stride, cell + stride];
        if neighbors.iter().any(|&neighbor| board.solid[neighbor] || board.door[neighbor]) {
            return true;
        }
        for neighbor in neighbors {
            if occupied[neighbor] == 0 {
                continue;
            }
            // A boulder already being checked counts as a wall: the two hold each other
            if self.checking.contains(&neighbor) || self.is_stuck(occupied, neighbor) {
                return true;
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::oracle::{explore, random_level, sketch, Random};

    /// Returns how many positions the bound called lost
    fn check_every_position(level: &crate::level::Level) -> usize {
        let board = Board::new(level).expect("a sketch has few traps");
        let Some(explored) = explore(&board, level, 200_000) else { return 0 };
        let mut bound = Bound::new(&board);
        let mut occupied = vec![0u8; board.size];
        let mut lost = 0;
        for (position, &exact) in explored.positions.iter().zip(&explored.pushes_left) {
            position.occupy(&mut occupied);
            for detect_stuck in [false, true] {
                let claimed = bound.pushes_left(&position.boulders, position.open_traps, &occupied, detect_stuck);
                match (claimed, exact) {
                    (None, None) => lost += usize::from(detect_stuck),
                    (None, Some(exact)) => panic!("called lost, but {exact} pushes solve {position:?} in {:?}", level.rows),
                    (Some(claimed), Some(exact)) => {
                        assert!(claimed <= exact, "claimed {claimed} but {exact} pushes solve {position:?} in {:?}", level.rows)
                    }
                    (Some(_), None) => {}
                }
            }
            position.vacate(&mut occupied);
        }
        lost
    }

    #[test]
    fn never_overestimates_on_any_position_of_the_sketch_levels() {
        let sketches: [&[&str]; 7] = [
            &["|@0.^|"],
            &["|....|", "|@00.|", "|..^^|", "|....|"],
            &["|.....|", "|@0*^^|", "|.0...|", "|.....|"],
            &["------", "|:...|", "|:...|", "|*...|", "|..0.|", "|.0..|", "|...@|", "------"],
            &["--------", "|:-----|", "|:-----|", "|*-----|", "|...*0.|", "|....0.|", "|.....@|", "--------"],
            &["------", "|@...|", "|.00.|", "|.00.|", "|...^|", "------"],
            &["-------", "|@.0.^|", "|.00..|", "|..0.:|", "|.....|", "-------"],
        ];
        for picture in sketches {
            check_every_position(&sketch(picture));
        }
    }

    #[test]
    fn never_overestimates_on_any_position_of_random_levels() {
        let mut random = Random::new(15);
        let mut lost = 0;
        for _ in 0..400 {
            lost += check_every_position(&random_level(&mut random));
        }
        assert!(lost > 1000, "only {lost} positions were called lost, too few to trust the check");
    }
}
