//! Minimal `server.properties` editing: set one key and keep everything else
//! (comments, order, unknown keys) exactly as it was. The full settings
//! editor comes in Step 3.

use std::path::Path;

use anyhow::{Context, Result};

/// Set `key=value`, adding the line if the key doesn't exist yet. If the file
/// doesn't exist (server never started), it's created; Minecraft fills in the
/// remaining defaults on first start.
pub async fn set(path: &Path, key: &str, value: &str) -> Result<()> {
    let text = match tokio::fs::read_to_string(path).await {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e).with_context(|| format!("could not read {}", path.display())),
    };
    let updated = set_in_text(&text, key, value);
    if updated != text {
        let tmp = path.with_extension("properties.tmp");
        tokio::fs::write(&tmp, &updated).await?;
        tokio::fs::rename(&tmp, path)
            .await
            .with_context(|| format!("could not write {}", path.display()))?;
    }
    Ok(())
}

fn set_in_text(text: &str, key: &str, value: &str) -> String {
    let mut found = false;
    let mut lines: Vec<String> = text
        .lines()
        .map(|line| {
            let is_key = !line.trim_start().starts_with('#')
                && line.split_once('=').is_some_and(|(k, _)| k.trim() == key);
            if is_key {
                found = true;
                format!("{key}={value}")
            } else {
                line.to_string()
            }
        })
        .collect();
    if !found {
        lines.push(format!("{key}={value}"));
    }
    lines.join("\n") + "\n"
}

#[cfg(test)]
mod tests {
    use super::set_in_text;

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
}
