//! Stored positions: one fixed-size record per position in a single flat array.
//! A record is the packed position, then its parent's slot, its cost and its bound.
//! A position's hash picks its slot. A taken slot sends it on to the next one.

const PARENT_BYTES: usize = 4;
const COST_BYTES: usize = 2;
const BOUND_BYTES: usize = 2;

/// The search stops storing when this share of the slots is taken. Lookups slow down sharply beyond it.
const FULL_NUMERATOR: usize = 4;
const FULL_DENOMINATOR: usize = 5;

/// The top bit of the bound field marks a position whose pushes have been generated
const EXPANDED_BIT: u16 = 1 << 15;

pub const NO_PARENT: u32 = u32::MAX;

pub struct Table {
    key_bytes: usize,
    record_bytes: usize,
    slots: usize,
    records: Vec<u8>,
    stored: usize,
}

pub enum Lookup {
    Found(u32),
    /// The empty slot where the position belongs
    Vacant(u32),
}

impl Table {
    /// As many slots as fit in `memory_bytes`, up to `most_slots`, each holding a key of `key_bytes`
    pub fn new(key_bytes: usize, memory_bytes: usize, most_slots: usize) -> Table {
        let record_bytes = key_bytes + PARENT_BYTES + COST_BYTES + BOUND_BYTES;
        let slots = (memory_bytes / record_bytes).clamp(1024, most_slots);
        // Zeroed memory, which the system hands over only as slots are written. A zero cost field marks an empty slot.
        let records = vec![0u8; slots * record_bytes];
        Table { key_bytes, record_bytes, slots, records, stored: 0 }
    }

    pub fn record_bytes(&self) -> usize {
        self.record_bytes
    }

    pub fn slots(&self) -> usize {
        self.slots
    }

    pub fn bytes(&self) -> usize {
        self.records.len()
    }

    pub fn stored(&self) -> usize {
        self.stored
    }

    pub fn is_full(&self) -> bool {
        self.stored >= self.slots / FULL_DENOMINATOR * FULL_NUMERATOR
    }

    pub fn clear(&mut self) {
        self.records.fill(0);
        self.stored = 0;
    }

    pub fn lookup(&self, key: &[u8]) -> Lookup {
        let mut slot = self.home_slot(key);
        loop {
            let record = self.record(slot);
            if Table::is_empty(record, self.key_bytes) {
                return Lookup::Vacant(slot as u32);
            }
            if &record[..self.key_bytes] == key {
                return Lookup::Found(slot as u32);
            }
            slot += 1;
            if slot == self.slots {
                slot = 0;
            }
        }
    }

    /// Writes a new position into the slot `lookup` found vacant
    pub fn insert(&mut self, slot: u32, key: &[u8], parent: u32, cost: u16, bound: u16) {
        let key_bytes = self.key_bytes;
        let record = self.record_mut(slot as usize);
        record[..key_bytes].copy_from_slice(key);
        self.stored += 1;
        self.set_path(slot, parent, cost);
        self.write_u16(slot, PARENT_BYTES + COST_BYTES, bound);
    }

    /// Replaces the way to reach a stored position with a cheaper one, and lets it be expanded again
    pub fn set_path(&mut self, slot: u32, parent: u32, cost: u16) {
        let key_bytes = self.key_bytes;
        let record = self.record_mut(slot as usize);
        record[key_bytes..key_bytes + PARENT_BYTES].copy_from_slice(&parent.to_le_bytes());
        self.write_u16(slot, PARENT_BYTES, cost + 1);
        let bound = self.bound(slot);
        self.write_u16(slot, PARENT_BYTES + COST_BYTES, bound);
    }

    pub fn key(&self, slot: u32) -> &[u8] {
        &self.record(slot as usize)[..self.key_bytes]
    }

    pub fn parent(&self, slot: u32) -> u32 {
        let record = self.record(slot as usize);
        let bytes = &record[self.key_bytes..self.key_bytes + PARENT_BYTES];
        u32::from_le_bytes(bytes.try_into().expect("four parent bytes"))
    }

    pub fn cost(&self, slot: u32) -> u16 {
        self.read_u16(slot, PARENT_BYTES) - 1
    }

    pub fn bound(&self, slot: u32) -> u16 {
        self.read_u16(slot, PARENT_BYTES + COST_BYTES) & !EXPANDED_BIT
    }

    pub fn is_expanded(&self, slot: u32) -> bool {
        self.read_u16(slot, PARENT_BYTES + COST_BYTES) & EXPANDED_BIT != 0
    }

    pub fn mark_expanded(&mut self, slot: u32) {
        let bound = self.read_u16(slot, PARENT_BYTES + COST_BYTES);
        self.write_u16(slot, PARENT_BYTES + COST_BYTES, bound | EXPANDED_BIT);
    }

    fn home_slot(&self, key: &[u8]) -> usize {
        ((hash(key) as u128 * self.slots as u128) >> 64) as usize
    }

    fn is_empty(record: &[u8], key_bytes: usize) -> bool {
        record[key_bytes + PARENT_BYTES] == 0 && record[key_bytes + PARENT_BYTES + 1] == 0
    }

    fn record(&self, slot: usize) -> &[u8] {
        &self.records[slot * self.record_bytes..(slot + 1) * self.record_bytes]
    }

    fn record_mut(&mut self, slot: usize) -> &mut [u8] {
        &mut self.records[slot * self.record_bytes..(slot + 1) * self.record_bytes]
    }

    fn read_u16(&self, slot: u32, offset_after_key: usize) -> u16 {
        let at = self.key_bytes + offset_after_key;
        let record = self.record(slot as usize);
        u16::from_le_bytes([record[at], record[at + 1]])
    }

    fn write_u16(&mut self, slot: u32, offset_after_key: usize, value: u16) {
        let at = self.key_bytes + offset_after_key;
        let record = self.record_mut(slot as usize);
        record[at..at + 2].copy_from_slice(&value.to_le_bytes());
    }
}

pub fn hash(key: &[u8]) -> u64 {
    let mut state = 0x9E37_79B9_7F4A_7C15u64;
    for chunk in key.chunks(8) {
        let mut word = [0u8; 8];
        word[..chunk.len()].copy_from_slice(chunk);
        state = (state ^ u64::from_le_bytes(word)).wrapping_mul(0xFF51_AFD7_ED55_8CCD);
        state ^= state >> 32;
    }
    state
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_it_stored_among_colliding_keys() {
        let mut table = Table::new(3, 1024 * 11, 1024);
        for number in 0..800u32 {
            let key = [number as u8, (number >> 8) as u8, 7];
            let Lookup::Vacant(slot) = table.lookup(&key) else { panic!("{number} was stored twice") };
            table.insert(slot, &key, number, number as u16, 5);
        }
        for number in 0..800u32 {
            let key = [number as u8, (number >> 8) as u8, 7];
            let Lookup::Found(slot) = table.lookup(&key) else { panic!("{number} was lost") };
            assert_eq!(table.parent(slot), number);
            assert_eq!(table.cost(slot), number as u16);
            assert_eq!(table.bound(slot), 5);
            assert!(!table.is_expanded(slot));
        }
        assert_eq!(table.stored(), 800);
    }

    #[test]
    fn a_cheaper_path_reopens_an_expanded_position() {
        let mut table = Table::new(2, 1024 * 10, 1024);
        let Lookup::Vacant(slot) = table.lookup(&[1, 2]) else { panic!("an empty table held the key") };
        table.insert(slot, &[1, 2], NO_PARENT, 9, 4);
        table.mark_expanded(slot);
        assert!(table.is_expanded(slot));
        table.set_path(slot, 3, 8);
        assert!(!table.is_expanded(slot));
        assert_eq!(table.cost(slot), 8);
        assert_eq!(table.bound(slot), 4);
    }
}
