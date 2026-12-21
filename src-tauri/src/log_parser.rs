//! Recognize interesting lines in a Minecraft server's console output.
//!
//! Lines look like `[12:00:00] [Server thread/INFO]: Steve joined the game`.
//! The message is everything after the first `]: `.

/// What a line tells us.
#[derive(Debug, PartialEq, Eq)]
pub enum LogEvent {
    /// The server finished starting and accepts players.
    Ready,
    Joined(String),
    Left(String),
    /// Another program already uses the server's port.
    PortInUse,
}

pub fn parse(line: &str) -> Option<LogEvent> {
    parse_clean(&strip_colors(line))
}

/// Paper colors its console output with ANSI codes (`ESC[...m`), even when
/// it goes into a pipe. Remove them, or `joined the game` isn't at the end.
fn strip_colors(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            // Skip `[`, the parameters, and the final letter.
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn parse_clean(line: &str) -> Option<LogEvent> {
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
        return is_player_name(name).then(|| LogEvent::Joined(name.into()));
    }
    if let Some(name) = message.strip_suffix(" left the game") {
        return is_player_name(name).then(|| LogEvent::Left(name.into()));
    }
    None
}

/// Java names: 3–16 letters, digits or `_`. Bedrock players joining through
/// Geyser/Floodgate (Bedrock crossplay, Step 8) get a `.` prefix. Checking this means a chat
/// message like `<Steve> Bob joined the game` can't fake a join.
fn is_player_name(name: &str) -> bool {
    let name = name.strip_prefix('.').unwrap_or(name);
    (1..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Why a server crashed or didn't start, in plain words.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Diagnosis {
    pub title: String,
    pub detail: String,
}

fn diagnosis(title: impl Into<String>, detail: impl Into<String>) -> Option<Diagnosis> {
    Some(Diagnosis {
        title: title.into(),
        detail: detail.into(),
    })
}

/// Look through a log or crash report for a cause we can explain. The most
/// specific causes are checked first.
pub fn diagnose(text: &str) -> Option<Diagnosis> {
    let line_with = |needle: &str| text.lines().find(|l| l.contains(needle));

    if text.contains("FAILED TO BIND TO PORT") {
        return diagnosis(
            "Another program is using the server's port",
            "Close the other program (or another server on the same port), then start again.",
        );
    }
    if text.contains("You need to agree to the EULA") {
        return diagnosis(
            "The Minecraft EULA wasn't accepted",
            "Start the server from Faber and accept the EULA when it asks.",
        );
    }
    if text.contains("java.lang.OutOfMemoryError") {
        return diagnosis(
            "The server ran out of memory",
            "Give it more memory in Properties → Memory and Java, or lower the view distance, or \
             use fewer mods or plugins.",
        );
    }
    if text.contains("UnsupportedClassVersionError")
        || text.contains("compiled by a more recent version of the Java Runtime")
    {
        return diagnosis(
            "Something needs a newer Java version",
            "A mod or plugin was made for a newer Minecraft version than this server runs. Use \
             the version of it made for this Minecraft version, or update the server.",
        );
    }
    // Fabric: missing or conflicting mods, listed under the headline.
    if text.contains("Incompatible mods found") || text.contains("Mod resolution failed") {
        let reason = text
            .lines()
            .map(|l| l.trim().trim_start_matches("- "))
            .find(|l| {
                l.starts_with("Mod '") || l.contains(" requires ") || l.contains("is incompatible")
            })
            .unwrap_or("Check the mods folder for missing or duplicate mods.");
        return diagnosis(
            "Some mods don't work together",
            format!("{reason} Add the missing mods or remove the ones that clash."),
        );
    }
    // Paper / Spigot: a plugin that doesn't load or start.
    if let Some(line) = line_with("Could not load 'plugins")
        && let Some(plugin) = line.split('\'').nth(1)
    {
        let plugin = plugin
            .trim_start_matches("plugins/")
            .trim_start_matches("plugins\\");
        return diagnosis(
            format!("A plugin couldn't load: {plugin}"),
            "It may be made for another Minecraft version or need another plugin. Update or \
             remove it.",
        );
    }
    if let Some(line) = line_with("Error occurred while enabling ") {
        let plugin = line
            .split("Error occurred while enabling ")
            .nth(1)
            .and_then(|rest| rest.split(" (").next())
            .unwrap_or("a plugin");
        return diagnosis(
            format!("A plugin failed to start: {plugin}"),
            "Update or remove it, then start the server again.",
        );
    }
    // Crash reports name what happened, and sometimes the mod behind it.
    if let Some(line) = line_with("Description: ") {
        let what = line
            .split("Description: ")
            .nth(1)
            .unwrap_or_default()
            .trim();
        let suspect = line_with("Suspected Mod")
            .and_then(|_| {
                text.lines()
                    .skip_while(|l| !l.contains("Suspected Mod"))
                    .nth(1)
                    .map(|l| l.trim().trim_start_matches("- ").to_string())
            })
            .filter(|s| !s.is_empty());
        return diagnosis(
            format!("The server crashed: {what}"),
            match suspect {
                Some(m) => format!("The crash report suspects this mod: {m}. Update or remove it."),
                None => "The crash report below has the details.".into(),
            },
        );
    }
    if text.contains("Exception in server tick loop")
        || text.contains("Encountered an unexpected exception")
    {
        return diagnosis(
            "The server crashed while running",
            "Look for the error just above, or for a crash report in the list. Mods and plugins \
             are the usual cause.",
        );
    }
    None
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
            Some(LogEvent::Joined("Steve".into()))
        );
        assert_eq!(
            parse("[12:02:00] [Server thread/INFO]: .BedrockGuy left the game"),
            Some(LogEvent::Left(".BedrockGuy".into()))
        );
        assert_eq!(
            parse("[12:00:00] [Server thread/WARN]: **** FAILED TO BIND TO PORT!"),
            Some(LogEvent::PortInUse)
        );
    }

    #[test]
    fn ignores_paper_colors() {
        assert_eq!(
            parse("\u{1b}[0;37m[02:07:41 INFO]: System chat: linagzai66 joined the game\u{1b}[m"),
            Some(LogEvent::Joined("linagzai66".into()))
        );
        assert_eq!(
            parse("\u{1b}[33m[02:09:00 INFO]: linagzai66 left the game\u{1b}[0m"),
            Some(LogEvent::Left("linagzai66".into()))
        );
    }

    #[test]
    fn recognizes_system_chat_format() {
        assert_eq!(
            parse("[18:26:19] [Server thread/INFO]: System chat: fabifabian joined the game"),
            Some(LogEvent::Joined("fabifabian".into()))
        );
        assert_eq!(
            parse("[18:26:38] [Server thread/INFO]: System chat: fabifabian left the game"),
            Some(LogEvent::Left("fabifabian".into()))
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

    #[test]
    fn explains_crashes() {
        let title = |text: &str| diagnose(text).map(|d| d.title);
        assert_eq!(
            title("[12:00:00] [Server thread/WARN]: **** FAILED TO BIND TO PORT!"),
            Some("Another program is using the server's port".into())
        );
        assert_eq!(
            title("Exception in thread \"main\" java.lang.OutOfMemoryError: Java heap space"),
            Some("The server ran out of memory".into())
        );
        assert_eq!(
            title(
                "Error: LinkageError occurred while loading main class\n\
                 java.lang.UnsupportedClassVersionError: x has been compiled by a more recent \
                 version of the Java Runtime"
            ),
            Some("Something needs a newer Java version".into())
        );
        assert_eq!(
            title(
                "[main/ERROR]: Incompatible mods found!\n\
                 net.fabricmc.loader.impl.FormattedException: Some of your mods are incompatible\n\
                 \t - Mod 'Sodium' (sodium) requires version 0.15 of 'Fabric API', which is missing!"
            ),
            Some("Some mods don't work together".into())
        );
        assert_eq!(
            title(
                "[12:00:00] [Server thread/ERROR]: Could not load 'plugins/Essentials.jar' in \
                 folder 'plugins'"
            ),
            Some("A plugin couldn't load: Essentials.jar".into())
        );
        assert_eq!(
            title(
                "[12:00:00] [Server thread/ERROR]: Error occurred while enabling WorldEdit v7.3 \
                 (Is it up to date?)"
            ),
            Some("A plugin failed to start: WorldEdit v7.3".into())
        );
        assert_eq!(
            title("---- Minecraft Crash Report ----\nDescription: Exception in server tick loop\n"),
            Some("The server crashed: Exception in server tick loop".into())
        );
        assert_eq!(title("[12:00:00] [Server thread/INFO]: Done (3.4s)!"), None);
    }
}
