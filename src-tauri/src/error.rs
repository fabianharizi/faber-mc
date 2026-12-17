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
            // `{:#}` includes the context chain: "could not save: access denied".
            message: format!("{error:#}"),
        }
    }
}

pub type CommandResult<T> = Result<T, CommandError>;
