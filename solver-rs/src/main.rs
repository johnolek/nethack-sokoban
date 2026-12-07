mod board;
mod bound;
mod level;
mod open_list;
#[cfg(test)]
mod oracle;
mod packing;
mod position;
mod search;
mod solve;
mod successors;
mod table;
mod worker;

fn main() {
    let command = std::env::args().nth(1);
    let result = match command.as_deref() {
        Some("successors") => successors::run(),
        Some("solve") => solve::run(),
        _ => Err("usage: sokoban-solver <successors|solve>".to_string()),
    };
    if let Err(message) = result {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
