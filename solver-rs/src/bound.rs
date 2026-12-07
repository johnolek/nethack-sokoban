//! A lower bound on the pushes left. Each open pit or hole needs its own boulder, and that boulder
//! needs at least as many pushes as it would alone on the board with every other trap filled in.

use crate::board::{Board, Cell, UNREACHABLE};

const NO_WAY: u32 = u32::MAX;
const MOST_ASSIGNMENT_ENTRIES: usize = 1024;

pub struct Bound<'a> {
    groups: Vec<TrapGroup>,
    lone: LoneBoulder<'a>,
    /// The groups with a trap still open in the position being judged, and how many each has
    open_groups: Vec<(usize, usize)>,
    usable_boulders: Vec<Cell>,
    /// `fewest[filled]` is the fewest pushes that plug `filled` traps of each open group
    fewest: Vec<u32>,
}

/// Traps that cost the same number of pushes from every square that is not a trap, such as the holes
/// behind one rolling-boulder trap. Any grouping keeps the bound from overestimating, because a
/// group charges each square the cheapest of its traps.
struct TrapGroup {
    traps: u32,
    /// The fewest pushes that plug one of these traps with a lone boulder starting on each square
    distances: Vec<u16>,
}

impl TrapGroup {
    fn costs_the_same_off_traps(&self, board: &Board, distances: &[u16]) -> bool {
        (0..board.size).all(|cell| board.trap_bit[cell].is_some() || self.distances[cell] == distances[cell])
    }

    fn add(&mut self, traps: u32, distances: &[u16]) {
        self.traps |= traps;
        for (cheapest, &distance) in self.distances.iter_mut().zip(distances) {
            *cheapest = (*cheapest).min(distance);
        }
    }
}

struct LoneBoulder<'a> {
    board: &'a Board,
    no_boulders: Vec<u8>,
    checking: Vec<Cell>,
}

impl<'a> Bound<'a> {
    pub fn new(board: &'a Board) -> Bound<'a> {
        let lone = LoneBoulder { board, no_boulders: vec![0; board.size], checking: Vec::new() };
        let mut groups: Vec<TrapGroup> = Vec::new();
        for bit in 0..32 {
            let trap = 1u32 << bit;
            if board.all_traps & trap == 0 {
                continue;
            }
            let distances = lone.distances(trap);
            match groups.iter_mut().find(|group| group.costs_the_same_off_traps(board, &distances)) {
                Some(group) => group.add(trap, &distances),
                None => groups.push(TrapGroup { traps: trap, distances }),
            }
        }
        // The assignment table has one entry per way to count plugged traps in each group
        while groups.iter().map(|group| group.traps.count_ones() as usize + 1).product::<usize>() > MOST_ASSIGNMENT_ENTRIES {
            let merged = groups.pop().expect("one group alone fits the table");
            groups.last_mut().expect("one group alone fits the table").add(merged.traps, &merged.distances);
        }
        Bound { groups, lone, open_groups: Vec::new(), usable_boulders: Vec::new(), fewest: Vec::new() }
    }

    /// At least this many pushes are left, or None when too few boulders can still plug anything.
    /// With `detect_stuck` off, only boulders on squares with no way to a trap count as lost.
    ///
    /// Each open trap is plugged by a different boulder. That boulder never enters another open
    /// trap, so its pushes are legal on a board where it is alone and the other traps are floor.
    /// The cheapest way to hand every open trap its own boulder at those costs is the bound.
    pub fn pushes_left(&mut self, boulders: &[Cell], open_traps: u32, occupied: &[u8], detect_stuck: bool) -> Option<u32> {
        self.open_groups.clear();
        for (index, group) in self.groups.iter().enumerate() {
            let open = (group.traps & open_traps).count_ones() as usize;
            if open > 0 {
                self.open_groups.push((index, open));
            }
        }
        self.usable_boulders.clear();
        for &cell in boulders {
            if self.is_dead_square(cell, open_traps) {
                continue;
            }
            if detect_stuck && !self.lone.can_still_plug(&self.groups, open_traps, occupied, cell) {
                continue;
            }
            self.usable_boulders.push(cell);
        }
        self.cheapest_assignment()
    }

    fn is_dead_square(&self, cell: Cell, open_traps: u32) -> bool {
        is_dead_square(&self.groups, cell, open_traps)
    }

    /// The fewest pushes that give every open trap one of the usable boulders, or None when they run short.
    /// It fills a table over "how many traps of each group are plugged so far", one boulder at a time.
    fn cheapest_assignment(&mut self) -> Option<u32> {
        let table_size: usize = self.open_groups.iter().map(|&(_, open)| open + 1).product();
        self.fewest.clear();
        self.fewest.resize(table_size, NO_WAY);
        self.fewest[0] = 0;
        for &cell in &self.usable_boulders {
            // From the fullest entry down, so this boulder is not handed two traps
            for filled in (0..table_size).rev() {
                if self.fewest[filled] == NO_WAY {
                    continue;
                }
                let mut stride = 1;
                for &(group, open) in &self.open_groups {
                    let distance = self.groups[group].distances[cell];
                    let has_room = filled / stride % (open + 1) < open;
                    if has_room && distance != UNREACHABLE {
                        let with_boulder = self.fewest[filled] + distance as u32;
                        self.fewest[filled + stride] = self.fewest[filled + stride].min(with_boulder);
                    }
                    stride *= open + 1;
                }
            }
        }
        let all_plugged = self.fewest[table_size - 1];
        (all_plugged != NO_WAY).then_some(all_plugged)
    }
}

/// True when a lone boulder on `cell` has no way to any open trap
fn is_dead_square(groups: &[TrapGroup], cell: Cell, open_traps: u32) -> bool {
    groups.iter().all(|group| group.traps & open_traps == 0 || group.distances[cell] == UNREACHABLE)
}

impl LoneBoulder<'_> {

    /// The fewest pushes that drop a lone boulder from each square into one of `open_traps`.
    /// The hero may stand on any square but a wall, so every push the real game allows is allowed here.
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
    fn can_still_plug(&mut self, groups: &[TrapGroup], open_traps: u32, occupied: &[u8], cell: Cell) -> bool {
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
                    Some(rested_at) if !is_dead_square(groups, rested_at, open_traps) => return true,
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
