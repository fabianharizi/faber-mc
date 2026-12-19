//! Fabric: a lightweight mod loader.
//!
//! Fabric's meta API serves a small "server launcher" jar for each
//! combination of Minecraft, loader and installer version. On first start it
//! downloads the loader's libraries, then runs the vanilla `server.jar` next
//! to it. We put that vanilla jar there ourselves (checksum-verified, from
//! the shared cache), so the launcher doesn't have to.

use anyhow::{Context, Result};
use serde::Deserialize;

use crate::download::http;
use crate::mojang::McVersion;

const META: &str = "https://meta.fabricmc.net/v2";

/// The file name the launcher jar gets in the server folder.
pub const LAUNCHER_JAR: &str = "fabric-server-launch.jar";

#[derive(Deserialize)]
struct Versioned {
    version: String,
    stable: bool,
}

#[derive(Deserialize)]
struct LoaderForGame {
    loader: Versioned,
}

async fn get_json<T: serde::de::DeserializeOwned>(url: &str) -> Result<T> {
    let value = http()
        .get(url)
        .send()
        .await
        .context("could not reach Fabric's version server")?
        .error_for_status()?
        .json()
        .await?;
    Ok(value)
}

/// The newest stable entry, or the newest of any kind if none is stable.
fn pick(versions: Vec<Versioned>) -> Option<String> {
    let stable = versions.iter().position(|v| v.stable);
    let index = stable.unwrap_or(0);
    versions.into_iter().nth(index).map(|v| v.version)
}

/// Minecraft versions Fabric supports, newest first.
pub async fn list_versions(include_snapshots: bool) -> Result<Vec<McVersion>> {
    let games: Vec<Versioned> = get_json(&format!("{META}/versions/game")).await?;
    Ok(games
        .into_iter()
        .filter(|g| include_snapshots || g.stable)
        .map(|g| McVersion {
            kind: if g.stable { "release" } else { "snapshot" }.into(),
            id: g.version,
        })
        .collect())
}

pub struct FabricLauncher {
    pub url: String,
    pub loader: String,
    pub installer: String,
}

/// The launcher for `game_version` with the newest stable loader and installer.
pub async fn resolve(game_version: &str) -> Result<FabricLauncher> {
    let loaders: Vec<LoaderForGame> =
        get_json(&format!("{META}/versions/loader/{game_version}")).await?;
    let loader = pick(loaders.into_iter().map(|l| l.loader).collect())
        .with_context(|| format!("Fabric doesn't support Minecraft {game_version}"))?;
    let installers: Vec<Versioned> = get_json(&format!("{META}/versions/installer")).await?;
    let installer = pick(installers).context("Fabric lists no installer versions")?;

    Ok(FabricLauncher {
        url: format!("{META}/versions/loader/{game_version}/{loader}/{installer}/server/jar"),
        loader,
        installer,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(version: &str, stable: bool) -> Versioned {
        Versioned {
            version: version.into(),
            stable,
        }
    }

    #[test]
    fn picks_newest_stable_else_newest() {
        assert_eq!(
            pick(vec![v("2.0.1", false), v("2.0.0", true), v("1.0", true)]),
            Some("2.0.0".into())
        );
        assert_eq!(pick(vec![v("0.1", false)]), Some("0.1".into()));
        assert_eq!(pick(vec![]), None);
    }

    /// Talks to the real API: `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_api() {
        let versions = list_versions(false).await.unwrap();
        assert!(versions.iter().any(|v| v.id == "1.21.4"));
        let launcher = resolve("1.21.4").await.unwrap();
        assert!(launcher.url.ends_with("/server/jar"));
        assert!(resolve("1.2.5").await.is_err(), "too old for Fabric");
    }
}
