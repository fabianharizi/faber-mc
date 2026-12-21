//! Reading and editing `server.properties` while keeping everything we don't
//! change (comments, line order, unknown keys) exactly as it was.
//!
//! The format is Java's `.properties`: `key=value` lines, `#` comments, and
//! backslash escapes (`\:`, `\=`, `\n`, `é`, ...). Minecraft writes keys
//! with `=`, so that's the only separator handled.

use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Property {
    pub key: String,
    pub value: String,
}

/// All properties, in file order. `None` if the file doesn't exist yet
/// (Minecraft creates it on first start).
pub async fn read(path: &Path) -> Result<Option<Vec<Property>>> {
    match tokio::fs::read_to_string(path).await {
        Ok(text) => Ok(Some(parse(&text))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).with_context(|| format!("could not read {}", path.display())),
    }
}

/// The folder of the world the server plays (`level-name`), "world" when
/// unset. Anything that could point outside the server's folder counts as
/// unset.
pub async fn level_name(server_dir: &Path) -> String {
    read(&server_dir.join("server.properties"))
        .await
        .ok()
        .flatten()
        .unwrap_or_default()
        .into_iter()
        .find(|p| p.key == "level-name")
        .map(|p| p.value.trim().to_string())
        .filter(|v| is_plain_name(v))
        .unwrap_or_else(|| "world".into())
}

/// A single folder name: no separators, not `.`/`..`.
pub fn is_plain_name(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':']) && name != "." && name != ".."
}

/// Set one property (see `set_many`).
pub async fn set(path: &Path, key: &str, value: &str) -> Result<()> {
    let change = Property {
        key: key.into(),
        value: value.into(),
    };
    set_many(path, &[change]).await
}

/// Set several properties, adding the ones that don't exist yet. If the file
/// doesn't exist, it's created; Minecraft fills in the other defaults on its
/// first start.
pub async fn set_many(path: &Path, changes: &[Property]) -> Result<()> {
    let text = match tokio::fs::read_to_string(path).await {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e).with_context(|| format!("could not read {}", path.display())),
    };
    let updated = changes
        .iter()
        .fold(text.clone(), |text, p| set_in_text(&text, &p.key, &p.value));
    if updated != text {
        let tmp = path.with_extension("properties.tmp");
        tokio::fs::write(&tmp, &updated).await?;
        tokio::fs::rename(&tmp, path)
            .await
            .with_context(|| format!("could not write {}", path.display()))?;
    }
    Ok(())
}

fn is_comment_or_blank(line: &str) -> bool {
    let line = line.trim_start();
    line.is_empty() || line.starts_with('#') || line.starts_with('!')
}

/// Split a line at its first unescaped `=` into the raw key and value.
fn split_line(line: &str) -> Option<(&str, &str)> {
    let mut escaped = false;
    for (i, c) in line.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            '=' => return Some((&line[..i], &line[i + 1..])),
            _ => {}
        }
    }
    None
}

fn parse(text: &str) -> Vec<Property> {
    text.lines()
        .filter(|line| !is_comment_or_blank(line))
        .filter_map(split_line)
        .map(|(key, value)| Property {
            key: unescape(key.trim()),
            value: unescape(value.trim_start()),
        })
        .collect()
}

fn set_in_text(text: &str, key: &str, value: &str) -> String {
    let new_line = format!("{}={}", escape(key, true), escape(value, false));
    let mut found = false;
    let mut lines: Vec<String> = text
        .lines()
        .map(|line| {
            let is_key = !is_comment_or_blank(line)
                && split_line(line).is_some_and(|(k, _)| unescape(k.trim()) == key);
            if is_key {
                found = true;
                new_line.clone()
            } else {
                line.to_string()
            }
        })
        .collect();
    if !found {
        lines.push(new_line);
    }
    lines.join("\n") + "\n"
}

/// Undo the escapes. `\uXXXX` are UTF-16 code units (an emoji is two of
/// them), so the text is collected as UTF-16 and converted at the end.
fn unescape(raw: &str) -> String {
    let mut units: Vec<u16> = Vec::with_capacity(raw.len());
    let push = |c: char, units: &mut Vec<u16>| {
        let mut buf = [0u16; 2];
        units.extend_from_slice(c.encode_utf16(&mut buf));
    };
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            push(c, &mut units);
            continue;
        }
        match chars.next() {
            Some('n') => push('\n', &mut units),
            Some('t') => push('\t', &mut units),
            Some('r') => push('\r', &mut units),
            Some('f') => push('\u{c}', &mut units),
            Some('u') => {
                let hex: String = chars.by_ref().take(4).collect();
                match u16::from_str_radix(&hex, 16) {
                    Ok(unit) if hex.len() == 4 => units.push(unit),
                    // Not a valid escape: keep the text as it was.
                    _ => "\\u"
                        .chars()
                        .chain(hex.chars())
                        .for_each(|c| push(c, &mut units)),
                }
            }
            Some(other) => push(other, &mut units),
            None => {}
        }
    }
    String::from_utf16_lossy(&units)
}

/// Escape for writing. Non-ASCII becomes `\uXXXX`, which every Minecraft
/// version reads correctly (older ones don't read the file as UTF-8).
fn escape(text: &str, is_key: bool) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, c) in text.chars().enumerate() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{c}' => out.push_str("\\f"),
            '=' | ':' | '#' | '!' => {
                out.push('\\');
                out.push(c);
            }
            // Leading spaces in a value would be trimmed when read back.
            ' ' if is_key || i == 0 => out.push_str("\\ "),
            c if c.is_ascii() => out.push(c),
            c => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_or_appends() {
        let text = "#Minecraft server properties\nmotd=Hi\nserver-port=25565\n";
        assert_eq!(
            set_in_text(text, "server-port", "25570"),
            "#Minecraft server properties\nmotd=Hi\nserver-port=25570\n"
        );
        assert_eq!(
            set_in_text("", "server-port", "25565"),
            "server-port=25565\n"
        );
        // A commented-out key is left alone and a real one is added.
        assert_eq!(
            set_in_text("#server-port=1\n", "server-port", "2"),
            "#server-port=1\nserver-port=2\n"
        );
    }

    #[test]
    fn parses_and_unescapes() {
        let text = "#comment\n\nmotd=Caf\\u00e9 \\: open\nlevel-seed=\nemoji=\\ud83d\\ude00\n";
        let parsed: Vec<(String, String)> =
            parse(text).into_iter().map(|p| (p.key, p.value)).collect();
        assert_eq!(
            parsed,
            [
                ("motd".to_string(), "Café : open".to_string()),
                ("level-seed".to_string(), String::new()),
                ("emoji".to_string(), "😀".to_string()),
            ]
        );
    }

    #[test]
    fn escaped_values_round_trip() {
        for value in [
            "Café: 50% off = great #1!",
            " leading space",
            "a\\b",
            "literal \\u0041",
            "😀 hi",
            "",
        ] {
            let text = set_in_text("", "motd", value);
            assert!(text.is_ascii(), "written as ASCII: {text}");
            assert_eq!(parse(&text)[0].value, value);
        }
    }
}
