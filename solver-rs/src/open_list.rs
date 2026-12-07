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

    pub fn pop(&mut self) -> Option<(usize, u32)> {
        while self.lowest < self.buckets.len() {
            if let Some(slot) = self.buckets[self.lowest].pop() {
                return Some((self.lowest, slot));
            }
            // Hands the emptied bucket's memory back
            self.buckets[self.lowest] = Vec::new();
            self.lowest += 1;
        }
        None
    }

    /// The lowest priority among the waiting entries that `is_live` accepts
    pub fn lowest_live(&self, is_live: impl Fn(usize, u32) -> bool) -> Option<usize> {
        (self.lowest..self.buckets.len()).find(|&priority| self.buckets[priority].iter().any(|&slot| is_live(priority, slot)))
    }
}
