//! `successors`: every push the hero can make from each position given on standard input.
//! The first line is the level. Each later line is a position, answered by one line of pushes.
//! Squares are numbered as the game engine numbers them.

use std::io::{self, BufRead, Write};

use serde::{Deserialize, Serialize};

use crate::board::{Board, Walk};
use crate::level::Level;
use crate::position::Position;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PositionLine {
    boulders: Vec<usize>,
    open_traps: u32,
    player: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Successor {
    from: usize,
    direction: usize,
    boulders: Vec<usize>,
    open_traps: u32,
    player: usize,
}

pub fn run() -> Result<(), String> {
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let level_line = lines.next().ok_or("no level on standard input")?.map_err(|error| error.to_string())?;
    let level: Level = serde_json::from_str(&level_line).map_err(|error| format!("level: {error}"))?;
    let board = Board::new(&level)?;
    let mut occupied = vec![0u8; board.size];
    let mut walk = Walk::new(&board);
    let stdout = io::stdout();
    let mut output = io::BufWriter::new(stdout.lock());
    for line in lines {
        let line = line.map_err(|error| error.to_string())?;
        let given: PositionLine = serde_json::from_str(&line).map_err(|error| format!("position: {error}"))?;
        let position = position_from(&board, &given);
        let successors = successors(&board, &position, &mut occupied, &mut walk);
        let answer = serde_json::to_string(&successors).map_err(|error| error.to_string())?;
        writeln!(output, "{answer}").map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn position_from(board: &Board, given: &PositionLine) -> Position {
    let mut boulders: Vec<usize> = given.boulders.iter().map(|&cell| board.from_engine_cell(cell)).collect();
    boulders.sort_unstable();
    Position { boulders, open_traps: given.open_traps, hero: board.from_engine_cell(given.player) }
}

fn successors(board: &Board, position: &Position, occupied: &mut [u8], walk: &mut Walk) -> Vec<Successor> {
    position.occupy(occupied);
    board.walk_distances(position.hero, position.open_traps, occupied, walk);
    let mut result = Vec::new();
    let mut previous = None;
    for &from in &position.boulders {
        // A pile lists its square once per boulder
        if previous == Some(from) {
            continue;
        }
        previous = Some(from);
        for direction in 0..4 {
            if !board.can_stand_behind(walk, from, direction) {
                continue;
            }
            let Some(outcome) = board.push(occupied, position.open_traps, from, direction) else { continue };
            let next = position.after_push(from, &outcome);
            result.push(Successor {
                from: board.engine_cell(from),
                direction,
                boulders: next.boulders.iter().map(|&cell| board.engine_cell(cell)).collect(),
                open_traps: next.open_traps,
                player: board.engine_cell(next.hero),
            });
        }
    }
    position.vacate(occupied);
    result
}
