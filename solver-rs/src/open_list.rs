/// Positions waiting to be expanded, grouped by priority. The lowest priority comes out first,
/// and within it the position added last.
pub struct OpenList {
    buckets: Vec<Vec<u32>>,
    lowest: usize,
}

impl OpenList {
    pub fn new() -> OpenList {
        OpenList { buckets: Vec::new(), lowest: 0 }
    }

    pub fn clear(&mut self) {
        self.buckets.clear();
        self.lowest = 0;
    }

    pub fn push(&mut self, priority: usize, slot: u32) {
        if priority >= self.buckets.len() {
            self.buckets.resize_with(priority + 1, Vec::new);
        }
        self.buckets[priority].push(slot);
        self.lowest = self.lowest.min(priority);
    }

    /// The lowest priority with an entry waiting
    pub fn lowest_priority(&mut self) -> Option<usize> {
        while self.lowest < self.buckets.len() && self.buckets[self.lowest].is_empty() {
            // Hands the emptied bucket's memory back
            self.buckets[self.lowest] = Vec::new();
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
        let slot = self.buckets[priority].pop()?;
        Some((priority, slot))
    }
}
