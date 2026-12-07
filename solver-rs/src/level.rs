use serde::Deserialize;

/// One level as `src/game/levels.json` writes it
#[derive(Deserialize, Clone)]
pub struct Level {
    pub id: String,
    pub rows: Vec<String>,
    pub start: [usize; 2],
    pub boulders: Vec<[usize; 2]>,
    pub traps: Vec<Trap>,
}

#[derive(Deserialize, Clone)]
pub struct Trap {
    pub kind: String,
    pub x: usize,
    pub y: usize,
}
