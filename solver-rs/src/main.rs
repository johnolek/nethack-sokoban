mod board;
mod level;
mod position;
mod successors;

fn main() {
    let command = std::env::args().nth(1);
    let result = match command.as_deref() {
        Some("successors") => successors::run(),
        _ => Err("usage: sokoban-solver successors".to_string()),
    };
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
