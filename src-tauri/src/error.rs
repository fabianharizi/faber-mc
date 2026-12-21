//! Errors as the UI sees them.
//!
//! Internally we use `anyhow::Error` everywhere (any error type, plus context
//! messages). At the command boundary we turn it into a `CommandError`, which
//! serializes to JSON like `{ "kind": "notFound", "message": "..." }`, so the
//! frontend can react to the kind (e.g. go back to the list on `notFound`).

use serde::Serialize;

/// Errors caused by the request rather than by a bug or the environment.
/// Code returns these (wrapped in `anyhow`) when the user should see a
/// specific, friendly message.
///
/// `thiserror` writes the `Display`/`Error` boilerplate for us: the
/// `#[error("...")]` text is what `to_string()` returns.
#[derive(Debug, thiserror::Error)]
pub enum UserError {
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    NotFound,
    Invalid,
    Internal,
}

#[derive(Debug, Serialize)]
pub struct CommandError {
    pub kind: ErrorKind,
    pub message: String,
}

/// `impl From<X> for Y` lets `?` convert X into Y automatically, so commands
/// can return `Result<T, CommandError>` and still use `?` on anyhow results.
impl From<anyhow::Error> for CommandError {
    fn from(error: anyhow::Error) -> Self {
        // `downcast_ref` checks whether the error inside is a `UserError`.
        let kind = match error.downcast_ref::<UserError>() {
            Some(UserError::NotFound(_)) => ErrorKind::NotFound,
            Some(UserError::Invalid(_)) => ErrorKind::Invalid,
            None => ErrorKind::Internal,
        };
        CommandError {
            kind,
            message: describe(&error),
        }
    }
}

/// The text the user sees for an error.
///
/// Normally that's `{:#}`, which includes the context chain: "could not
/// save: access denied". But when the cause is a failed connection, the
/// chain ends in technical text like "error sending request for url (...)",
/// so we show only our own top message and say what to check. The full
/// chain still goes to the log file.
pub fn describe(error: &anyhow::Error) -> String {
    // `chain()` walks from the outermost context down to the root cause.
    // `downcast_ref` asks each one "are you a reqwest::Error?".
    let offline = error.chain().any(|cause| {
        cause
            .downcast_ref::<reqwest::Error>()
            .is_some_and(|e| e.is_connect() || e.is_timeout())
    });
    if offline {
        log::warn!("{error:#}");
        let top = error.to_string();
        let top = top.trim_end_matches('.');
        format!("{top}. Check your internet connection and try again.")
    } else {
        format!("{error:#}")
    }
}

pub type CommandResult<T> = Result<T, CommandError>;

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Context;

    #[tokio::test]
    async fn connection_failures_read_plainly() {
        // Nothing listens on port 1, so this fails with a connect error.
        let error = reqwest::get("http://127.0.0.1:1/")
            .await
            .context("couldn't reach Modrinth")
            .unwrap_err();
        assert_eq!(
            describe(&error),
            "couldn't reach Modrinth. Check your internet connection and try again."
        );
    }

    #[test]
    fn other_errors_keep_their_chain() {
        let error = anyhow::anyhow!("access denied").context("could not save");
        assert_eq!(describe(&error), "could not save: access denied");
    }
}
