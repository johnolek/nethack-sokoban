//! The level's fixed layout and the game engine's walking and pushing rules on flat arrays.
//! `src/game/engine.ts` is the truth.

use crate::level::Level;

pub type Cell = usize;

pub const UNREACHABLE: u16 = u16::MAX;
pub const DIRECTION_KEYS: [&str; 4] = ["h", "j", "k", "l"];

struct WalkStep {
    offset: isize,
    /// A diagonal step's two orthogonal neighbors
    sides: Option<(isize, isize)>,
}

pub struct Board {
    /// Row length of the grid. A ring of stone surrounds the level, so a neighbor's index is always in range.
    pub width: usize,
    pub size: usize,
    level_width: usize,
    /// Walls and stone: they stop the hero, pushes and rolls
    pub solid: Vec<bool>,
    /// Closed doors stop the hero and pushes. They are not "bad rock" for squeezes.
    pub door: Vec<bool>,
    pub rolling: Vec<bool>,
    /// Each pit and hole's bit in a position's open-trap mask, in the order the level lists them
    pub trap_bit: Vec<Option<u8>>,
    pub all_traps: u32,
    /// Offsets for h, j, k, l
    pub steps: [isize; 4],
    walk_steps: [WalkStep; 8],
}

pub struct PushOutcome {
    /// Where the pushed boulder came to rest, or None when it plugged a pit or hole
    pub rested_at: Option<Cell>,
    pub open_traps: u32,
    /// The square the boulder left, or the square behind it when more boulders are piled there
    pub hero: Cell,
    pub hero_stayed: bool,
}

enum Landing {
    Plugged(Cell),
    Rested(Cell),
}

pub struct Walk {
    pub distances: Vec<u16>,
    queue: Vec<u16>,
}

impl Walk {
    pub fn new(board: &Board) -> Walk {
        Walk { distances: vec![UNREACHABLE; board.size], queue: Vec::with_capacity(board.size) }
    }

    pub fn reaches(&self, cell: Cell) -> bool {
        self.distances[cell] != UNREACHABLE
    }

    /// The lowest square the hero can reach stands for the whole area it can walk
    pub fn representative(&self) -> Cell {
        self.distances.iter().position(|&distance| distance != UNREACHABLE).expect("the hero reaches its own square")
    }
}

impl Board {
    pub fn new(level: &Level) -> Result<Board, String> {
        let level_width = level.rows.first().map_or(0, |row| row.len());
        let width = level_width + 2;
        let size = width * (level.rows.len() + 2);
        let mut board = Board {
            width,
            size,
            level_width,
            solid: vec![true; size],
            door: vec![false; size],
            rolling: vec![false; size],
            trap_bit: vec![None; size],
            all_traps: 0,
            steps: [-1, width as isize, -(width as isize), 1],
            walk_steps: Board::walk_steps(width as isize),
        };
        for (y, row) in level.rows.iter().enumerate() {
            for (x, symbol) in row.bytes().enumerate() {
                let cell = board.cell(x, y);
                board.solid[cell] = matches!(symbol, b'-' | b'|' | b' ');
                board.door[cell] = symbol == b'+';
            }
        }
        let mut bit = 0u8;
        for trap in &level.traps {
            let cell = board.cell(trap.x, trap.y);
            if trap.kind == "rolling" {
                board.rolling[cell] = true;
                continue;
            }
            if bit == 32 {
                return Err(format!("{}: more than 32 pits and holes", level.id));
            }
            board.trap_bit[cell] = Some(bit);
            board.all_traps |= 1 << bit;
            bit += 1;
        }
        Ok(board)
    }

    fn walk_steps(width: isize) -> [WalkStep; 8] {
        [
            WalkStep { offset: -1, sides: None },
            WalkStep { offset: width, sides: None },
            WalkStep { offset: -width, sides: None },
            WalkStep { offset: 1, sides: None },
            WalkStep { offset: -width - 1, sides: Some((-1, -width)) },
            WalkStep { offset: -width + 1, sides: Some((1, -width)) },
            WalkStep { offset: width - 1, sides: Some((-1, width)) },
            WalkStep { offset: width + 1, sides: Some((1, width)) },
        ]
    }

    pub fn cell(&self, x: usize, y: usize) -> Cell {
        (y + 1) * self.width + x + 1
    }

    pub fn x(&self, cell: Cell) -> usize {
        cell % self.width - 1
    }

    pub fn y(&self, cell: Cell) -> usize {
        cell / self.width - 1
    }

    /// The square's index as the game engine counts it: y * level width + x
    pub fn engine_cell(&self, cell: Cell) -> usize {
        self.y(cell) * self.level_width + self.x(cell)
    }

    pub fn from_engine_cell(&self, engine_cell: usize) -> Cell {
        self.cell(engine_cell % self.level_width, engine_cell / self.level_width)
    }

    pub fn is_open_trap(&self, cell: Cell, open_traps: u32) -> bool {
        match self.trap_bit[cell] {
            Some(bit) => open_traps & (1 << bit) != 0,
            None => false,
        }
    }

    /// NetHack's bad_rock() under Sokoban rules: a boulder, wall or stone
    fn is_bad_rock(&self, occupied: &[u8], cell: Cell) -> bool {
        self.solid[cell] || occupied[cell] > 0
    }

    pub fn walk_distances(&self, hero: Cell, open_traps: u32, occupied: &[u8], walk: &mut Walk) {
        walk.distances.fill(UNREACHABLE);
        walk.queue.clear();
        walk.distances[hero] = 0;
        walk.queue.push(hero as u16);
        let mut head = 0;
        while head < walk.queue.len() {
            let cell = walk.queue[head] as Cell;
            head += 1;
            for step in &self.walk_steps {
                let target = cell.wrapping_add_signed(step.offset);
                if walk.distances[target] != UNREACHABLE {
                    continue;
                }
                if self.solid[target] || self.door[target] || occupied[target] > 0 {
                    continue;
                }
                if self.is_open_trap(target, open_traps) {
                    continue;
                }
                if let Some((side_a, side_b)) = step.sides {
                    let squeezed = self.is_bad_rock(occupied, cell.wrapping_add_signed(side_a))
                        && self.is_bad_rock(occupied, cell.wrapping_add_signed(side_b));
                    if squeezed {
                        continue;
                    }
                }
                walk.distances[target] = walk.distances[cell] + 1;
                walk.queue.push(target as u16);
            }
        }
    }

    /// None when the push is impossible
    pub fn push(&self, occupied: &[u8], open_traps: u32, from: Cell, direction: usize) -> Option<PushOutcome> {
        let step = self.steps[direction];
        let next = from.wrapping_add_signed(step);
        if self.solid[next] || self.door[next] || occupied[next] > 0 {
            return None;
        }
        let landing = if self.is_open_trap(next, open_traps) {
            Landing::Plugged(next)
        } else if self.rolling[next] {
            self.roll(open_traps, from, step)?
        } else {
            Landing::Rested(next)
        };
        let hero_stayed = occupied[from] > 1;
        let hero = if hero_stayed { from.wrapping_add_signed(-step) } else { from };
        Some(match landing {
            Landing::Plugged(trap) => {
                let bit = self.trap_bit[trap].expect("a plugged square is a pit or hole");
                PushOutcome { rested_at: None, open_traps: open_traps & !(1 << bit), hero, hero_stayed }
            }
            Landing::Rested(cell) => PushOutcome { rested_at: Some(cell), open_traps, hero, hero_stayed },
        })
    }

    /// Sokoban rolling-boulder traps have no launch spot. The boulder rolls through other boulders
    /// until a pit, a hole or a wall stops it.
    fn roll(&self, open_traps: u32, from: Cell, step: isize) -> Option<Landing> {
        let mut cell = from;
        loop {
            cell = cell.wrapping_add_signed(step);
            if self.is_open_trap(cell, open_traps) {
                return Some(Landing::Plugged(cell));
            }
            // The engine breaks a closed door here. Doors stay shut in this model.
            if self.door[cell] {
                return None;
            }
            if self.solid[cell.wrapping_add_signed(step)] {
                return Some(Landing::Rested(cell));
            }
        }
    }

    pub fn can_stand_behind(&self, walk: &Walk, from: Cell, direction: usize) -> bool {
        walk.reaches(from.wrapping_add_signed(-self.steps[direction]))
    }
}
