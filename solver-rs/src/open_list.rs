/// Entries are kept in pieces of this size. A list then grows a piece at a time and never copies
/// itself into a block twice as big, so its memory stays close to what it holds.
const PIECE_ENTRIES: usize = 4096;
const ENTRY_BYTES: usize = 4;

/// Positions waiting to be expanded, grouped by priority. The lowest priority comes out first,
/// and within it the position added last.
pub struct OpenList {
    buckets: Vec<Vec<Vec<u32>>>,
    lowest: usize,
    pieces: usize,
}

impl OpenList {
    pub fn new() -> OpenList {
        OpenList { buckets: Vec::new(), lowest: 0, pieces: 0 }
    }

    pub fn clear(&mut self) {
        self.buckets.clear();
        self.lowest = 0;
        self.pieces = 0;
    }

    /// The memory the waiting entries take
    pub fn bytes(&self) -> usize {
        self.pieces * PIECE_ENTRIES * ENTRY_BYTES
    }

    pub fn push(&mut self, priority: usize, slot: u32) {
        if priority >= self.buckets.len() {
            self.buckets.resize_with(priority + 1, Vec::new);
        }
        let bucket = &mut self.buckets[priority];
        if bucket.last().map_or(true, |piece| piece.len() == PIECE_ENTRIES) {
            bucket.push(Vec::with_capacity(PIECE_ENTRIES));
            self.pieces += 1;
        }
        bucket.last_mut().expect("the bucket has a piece with room").push(slot);
        self.lowest = self.lowest.min(priority);
    }

    /// The lowest priority with an entry waiting
    pub fn lowest_priority(&mut self) -> Option<usize> {
        while self.lowest < self.buckets.len() && self.buckets[self.lowest].is_empty() {
            self.lowest += 1;
        }
        (self.lowest < self.buckets.len()).then_some(self.lowest)
    }

    /// Takes an entry whose priority is at most `highest`
    pub fn pop(&mut self, highest: usize) -> Option<(usize, u32)> {
        let priority = self.lowest_priority()?;
        if priority > highest {
            return None;
        }
        let bucket = &mut self.buckets[priority];
        let piece = bucket.last_mut()?;
        let slot = piece.pop()?;
        if piece.is_empty() {
            bucket.pop();
            self.pieces -= 1;
        }
        Some((priority, slot))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hands_back_every_entry_lowest_priority_first_and_frees_its_memory() {
        let mut open = OpenList::new();
        let entries = PIECE_ENTRIES as u32 * 2 + 5;
        for slot in 0..entries {
            open.push(7, slot);
            open.push(3, slot);
        }
        assert_eq!(open.bytes(), 6 * PIECE_ENTRIES * ENTRY_BYTES);
        assert_eq!(open.pop(2), None);
        for slot in (0..entries).rev() {
            assert_eq!(open.pop(9), Some((3, slot)));
        }
        for slot in (0..entries).rev() {
            assert_eq!(open.pop(9), Some((7, slot)));
        }
        assert_eq!(open.pop(9), None);
        assert_eq!(open.bytes(), 0);
    }
}
