//! Spec support: tiny levels, and every position of one with the exact number of pushes it needs.

use std::collections::HashMap;

use crate::board::{Board, Walk};
use crate::level::{Level, Trap};
use crate::position::Position;

/// `@` hero, `0` boulder, `^` hole, `:` pit, `*` rolling-boulder trap
pub fn sketch(picture: &[&str]) -> Level {
    let mut level = Level { id: "sketch".to_string(), rows: Vec::new(), start: [0, 0], boulders: Vec::new(), traps: Vec::new() };
    for (y, line) in picture.iter().enumerate() {
        let mut row = String::new();
        for (x, symbol) in line.chars().enumerate() {
            match symbol {
                '@' => level.start = [x, y],
                '0' => level.boulders.push([x, y]),
                '^' => level.traps.push(Trap { kind: "hole".to_string(), x, y }),
                ':' => level.traps.push(Trap { kind: "pit".to_string(), x, y }),
                '*' => level.traps.push(Trap { kind: "rolling".to_string(), x, y }),
                _ => {}
            }
            row.push(if "@0^:*".contains(symbol) { '.' } else { symbol });
        }
        level.rows.push(row);
    }
    level
}

/// Seeded pseudo-random numbers. A failure replays the same way.
pub struct Random(u64);

impl Random {
    pub fn new(seed: u64) -> Random {
        Random(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    pub fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % limit as u64) as usize
    }
}

/// A small walled room with boulders and traps scattered over it and a few inner walls
pub fn random_level(random: &mut Random) -> Level {
    let width = 4 + random.below(4);
    let height = 3 + random.below(3);
    let mut picture = vec![vec!['.'; width]; height];
    let boulders = 2 + random.below(3);
    let traps = 1 + random.below(boulders);
    let rolling = random.below(3) / 2;
    let mut symbols = vec!['@'];
    symbols.extend(std::iter::repeat('0').take(boulders));
    symbols.extend((0..traps).map(|index| if index % 2 == 0 { '^' } else { ':' }));
    symbols.extend(std::iter::repeat('*').take(rolling));
    // The smallest room has twelve squares and at most ten symbols go in, so a free square always turns up
    for symbol in symbols {
        loop {
            let x = random.below(width);
            let y = random.below(height);
            if picture[y][x] == '.' {
                picture[y][x] = symbol;
                break;
            }
        }
    }
    for row in picture.iter_mut() {
        for symbol in row.iter_mut() {
            if *symbol == '.' && random.below(6) == 0 {
                *symbol = '-';
            }
        }
    }
    let wall = "-".repeat(width + 2);
    let mut lines = vec![wall.clone()];
    lines.extend(picture.iter().map(|row| format!("|{}|", row.iter().collect::<String>())));
    lines.push(wall);
    let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
    sketch(&lines)
}

/// Every position reachable from a level's start. The hero's square is the lowest it can walk to.
pub struct Explored {
    pub positions: Vec<Position>,
    /// The fewest pushes that solve each position, or None when nothing does
    pub pushes_left: Vec<Option<u32>>,
}

/// None when the level has more than `limit` positions
pub fn explore(board: &Board, level: &Level, limit: usize) -> Option<Explored> {
    let mut occupied = vec![0u8; board.size];
    let mut walk = Walk::new(board);
    let mut numbers: HashMap<Position, usize> = HashMap::new();
    let mut positions = Vec::new();
    let mut parents: Vec<Vec<usize>> = Vec::new();
    let start = normalized(board, Position::start(board, level), &mut occupied, &mut walk);
    numbers.insert(start.clone(), 0);
    positions.push(start);
    parents.push(Vec::new());
    let mut next = 0;
    while next < positions.len() {
        let position = positions[next].clone();
        if position.open_traps != 0 {
            for successor in successors(board, &position, &mut occupied, &mut walk) {
                let number = *numbers.entry(successor.clone()).or_insert_with(|| {
                    positions.push(successor);
                    parents.push(Vec::new());
                    positions.len() - 1
                });
                parents[number].push(next);
            }
        }
        if positions.len() > limit {
            return None;
        }
        next += 1;
    }
    let mut pushes_left = vec![None; positions.len()];
    let mut queue: Vec<usize> = (0..positions.len()).filter(|&number| positions[number].open_traps == 0).collect();
    for &solved in &queue {
        pushes_left[solved] = Some(0);
    }
    let mut head = 0;
    while head < queue.len() {
        let number = queue[head];
        head += 1;
        for &parent in &parents[number] {
            if pushes_left[parent].is_none() {
                pushes_left[parent] = Some(pushes_left[number].expect("queued positions have a count") + 1);
                queue.push(parent);
            }
        }
    }
    Some(Explored { positions, pushes_left })
}

fn normalized(board: &Board, mut position: Position, occupied: &mut [u8], walk: &mut Walk) -> Position {
    position.occupy(occupied);
    board.walk_distances(position.hero, position.open_traps, occupied, walk);
    position.vacate(occupied);
    position.hero = walk.representative();
    position
}

fn successors(board: &Board, position: &Position, occupied: &mut [u8], walk: &mut Walk) -> Vec<Position> {
    position.occupy(occupied);
    board.walk_distances(position.hero, position.open_traps, occupied, walk);
    let mut pushed = Vec::new();
    for &from in &position.boulders {
        for direction in 0..4 {
            if !board.can_stand_behind(walk, from, direction) {
                continue;
            }
            if let Some(outcome) = board.push(occupied, position.open_traps, from, direction) {
                pushed.push(position.after_push(from, &outcome));
            }
        }
    }
    position.vacate(occupied);
    pushed.into_iter().map(|next| normalized(board, next, occupied, walk)).collect()
}
