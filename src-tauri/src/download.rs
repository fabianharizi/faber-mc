//! HTTP downloads with checksum verification.
//!
//! Every file we download (server jars, Java runtimes) comes with a published
//! checksum. We hash the bytes while streaming them to disk and refuse the file
//! if the hash doesn't match, so a corrupted or tampered download never runs.

use std::path::Path;
use std::sync::OnceLock;

use anyhow::{Context, Result, bail};
use futures_util::StreamExt;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

/// One shared HTTP client for the whole app (it keeps a connection pool).
///
/// `OnceLock` is a "create on first use, then reuse forever" container. It's
/// the standard way to have a lazily created global in Rust.
pub fn http() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            // APIs like PaperMC and Modrinth ask for a descriptive User-Agent.
            .user_agent(concat!("faber/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("failed to build HTTP client")
    })
}

/// The checksum a download must match, as a lowercase hex string.
#[derive(Clone, Debug)]
pub enum Checksum {
    Sha1(String),
    Sha256(String),
    /// The source publishes no checksum (Fabric's launcher jar). Only use
    /// this for files whose cache name pins the exact version.
    None,
}

impl Checksum {
    fn expected(&self) -> &str {
        match self {
            Checksum::Sha1(s) | Checksum::Sha256(s) => s,
            Checksum::None => "",
        }
    }
}

/// Wraps either hash algorithm behind the same three methods.
enum Hasher {
    Sha1(Sha1),
    Sha256(Sha256),
    None,
}

impl Hasher {
    fn new(checksum: &Checksum) -> Self {
        match checksum {
            Checksum::Sha1(_) => Hasher::Sha1(Sha1::new()),
            Checksum::Sha256(_) => Hasher::Sha256(Sha256::new()),
            Checksum::None => Hasher::None,
        }
    }

    fn update(&mut self, data: &[u8]) {
        match self {
            Hasher::Sha1(h) => h.update(data),
            Hasher::Sha256(h) => h.update(data),
            Hasher::None => {}
        }
    }

    // `self` (not `&self`) means this consumes the hasher: it can't be used after.
    fn finish(self) -> String {
        match self {
            Hasher::Sha1(h) => hex::encode(h.finalize()),
            Hasher::Sha256(h) => hex::encode(h.finalize()),
            Hasher::None => String::new(),
        }
    }
}

/// True if `path` exists and already has the expected checksum.
async fn already_downloaded(path: &Path, checksum: &Checksum) -> bool {
    if let Checksum::None = checksum {
        // Nothing to verify: a complete file exists (`.part` files are only
        // renamed once fully downloaded).
        return path.is_file();
    }
    // `let ... else` = "if this pattern doesn't match, run the else block".
    let Ok(bytes) = tokio::fs::read(path).await else {
        return false;
    };
    let mut hasher = Hasher::new(checksum);
    hasher.update(&bytes);
    hasher.finish().eq_ignore_ascii_case(checksum.expected())
}

/// How often to report progress (reporting every chunk would flood the UI).
const PROGRESS_STEP_BYTES: u64 = 512 * 1024;

/// How many times a download is tried before giving up.
const ATTEMPTS: u32 = 3;

/// Download `url` to `dest`, verifying `checksum`, retrying a few times if
/// the connection drops or the data arrives corrupted.
///
/// `on_progress(downloaded_bytes, total_bytes)` is called as data arrives.
/// The data is written to `<dest>.part` first and only renamed to `dest` once
/// the checksum matches, so `dest` is never a half-written file.
pub async fn download(
    url: &str,
    dest: &Path,
    checksum: &Checksum,
    mut on_progress: impl FnMut(u64, Option<u64>),
) -> Result<()> {
    if already_downloaded(dest, checksum).await {
        return Ok(());
    }
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let mut attempt = 1;
    loop {
        // `&mut on_progress` lends the callback to each attempt instead of
        // giving it away, so the next attempt can use it again.
        match download_once(url, dest, checksum, &mut on_progress).await {
            Ok(()) => return Ok(()),
            Err(e) if attempt < ATTEMPTS => {
                log::warn!("download attempt {attempt} failed, retrying: {e:#}");
                tokio::time::sleep(std::time::Duration::from_secs(u64::from(attempt) * 2)).await;
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

async fn download_once(
    url: &str,
    dest: &Path,
    checksum: &Checksum,
    on_progress: &mut impl FnMut(u64, Option<u64>),
) -> Result<()> {
    // `?` returns early with the error; `with_context` adds a readable message.
    let response = http()
        .get(url)
        .send()
        .await
        .with_context(|| {
            let host = reqwest::Url::parse(url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .unwrap_or_else(|| url.to_owned());
            format!("couldn't download from {host}")
        })?
        .error_for_status()?;
    let total = response.content_length();

    let part = dest.with_extension("part");
    let mut file = tokio::fs::File::create(&part).await?;
    let mut hasher = Hasher::new(checksum);
    let mut downloaded = 0u64;
    let mut last_reported = 0u64;
    let mut stream = response.bytes_stream();

    on_progress(0, total);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.context("download interrupted")?;
        hasher.update(&chunk);
        file.write_all(&chunk).await?;
        downloaded += chunk.len() as u64;
        if downloaded - last_reported >= PROGRESS_STEP_BYTES {
            on_progress(downloaded, total);
            last_reported = downloaded;
        }
    }
    on_progress(downloaded, total);
    file.flush().await?;
    drop(file); // close the file before renaming it (required on Windows)

    let actual = hasher.finish();
    if !actual.eq_ignore_ascii_case(checksum.expected()) {
        let _ = tokio::fs::remove_file(&part).await;
        bail!(
            "checksum mismatch for {url}: expected {}, got {actual}",
            checksum.expected()
        );
    }
    tokio::fs::rename(&part, dest).await?;
    Ok(())
}
