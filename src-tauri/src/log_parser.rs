//! Recognize interesting lines in a Minecraft server's console output.
//!
//! Lines look like `[12:00:00] [Server thread/INFO]: Steve joined the game`.
//! The message is everything after the first `]: `.

/// What a line tells us. `'a` ("lifetime a") means the borrowed `&str` names
/// point into the original line, so no copying is needed.
#[derive(Debug, PartialEq, Eq)]
pub enum LogEvent<'a> {
    /// The server finished starting and accepts players.
    Ready,
    Joined(&'a str),
    Left(&'a str),
    /// Another program already uses the server's port.
    PortInUse,
}

pub fn parse(line: &str) -> Option<LogEvent<'_>> {
    if line.contains("Done (") && line.contains("For help") {
        return Some(LogEvent::Ready);
    }
    if line.contains("FAILED TO BIND TO PORT") {
        return Some(LogEvent::PortInUse);
    }
    let (_, message) = line.split_once("]: ")?;
    // Newer versions (26.x) log server messages as `System chat: <text>`.
    let message = message.strip_prefix("System chat: ").unwrap_or(message);
    if let Some(name) = message.strip_suffix(" joined the game") {
        return is_player_name(name).then_some(LogEvent::Joined(name));
    }
    if let Some(name) = message.strip_suffix(" left the game") {
        return is_player_name(name).then_some(LogEvent::Left(name));
    }
    None
}

/// Java names: 3–16 letters, digits or `_`. Bedrock players joining through
/// Geyser/Floodgate (Bedrock crossplay, Step 7) get a `.` prefix. Checking this means a chat
/// message like `<Steve> Bob joined the game` can't fake a join.
fn is_player_name(name: &str) -> bool {
    let name = name.strip_prefix('.').unwrap_or(name);
    (1..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_events() {
        assert_eq!(
            parse(r#"[12:00:01] [Server thread/INFO]: Done (3.456s)! For help, type "help""#),
            Some(LogEvent::Ready)
        );
        assert_eq!(
            parse("[12:01:00] [Server thread/INFO]: Steve joined the game"),
            Some(LogEvent::Joined("Steve"))
        );
        assert_eq!(
            parse("[12:02:00] [Server thread/INFO]: .BedrockGuy left the game"),
            Some(LogEvent::Left(".BedrockGuy"))
        );
        assert_eq!(
            parse("[12:00:00] [Server thread/WARN]: **** FAILED TO BIND TO PORT!"),
            Some(LogEvent::PortInUse)
        );
    }

    #[test]
    fn recognizes_system_chat_format() {
        assert_eq!(
            parse("[18:26:19] [Server thread/INFO]: System chat: fabifabian joined the game"),
            Some(LogEvent::Joined("fabifabian"))
        );
        assert_eq!(
            parse("[18:26:38] [Server thread/INFO]: System chat: fabifabian left the game"),
            Some(LogEvent::Left("fabifabian"))
        );
    }

    #[test]
    fn ignores_chat_and_noise() {
        assert_eq!(
            parse("[12:03:00] [Server thread/INFO]: <Steve> Bob joined the game"),
            None
        );
        assert_eq!(
            parse("[12:03:00] [Server thread/INFO]: Preparing spawn area: 42%"),
            None
        );
        assert_eq!(parse("no brackets at all"), None);
    }
}
