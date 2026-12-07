use crate::board::{Board, Cell};

const NO_BOULDER: u8 = u8::MAX;

/// Turns a position into a table key: each boulder's floor number in order, the open traps, the hero's floor number
pub struct Packing {
    floor_number: Vec<u8>,
    floor_cells: Vec<Cell>,
    boulder_count: usize,
    trap_bytes: usize,
}

impl Packing {
    pub fn new(board: &Board, boulder_count: usize) -> Result<Packing, String> {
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

    pub fn key_bytes(&self) -> usize {
        self.boulder_count + self.trap_bytes + 1
    }

    pub fn pack(&self, boulders: &[Cell], open_traps: u32, hero: Cell, key: &mut [u8]) {
        for (index, byte) in key[..self.boulder_count].iter_mut().enumerate() {
            *byte = boulders.get(index).map_or(NO_BOULDER, |&cell| self.floor_number[cell]);
        }
        let traps = &open_traps.to_le_bytes()[..self.trap_bytes];
        key[self.boulder_count..self.boulder_count + self.trap_bytes].copy_from_slice(traps);
        key[self.boulder_count + self.trap_bytes] = self.floor_number[hero];
    }

    /// Fills `boulders` and returns the open traps and the hero's square
    pub fn unpack(&self, key: &[u8], boulders: &mut Vec<Cell>) -> (u32, Cell) {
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
