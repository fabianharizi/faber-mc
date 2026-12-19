//! Commands behind the temporary "Dev" page: the playit.gg tunnel experiment
//! from Step 0. Step 4 replaces it with per-server sharing; then this file goes.

use tauri::{AppHandle, State};

use crate::playit;

/// These older commands return plain strings as errors; the real commands
/// use `CommandError` (see error.rs).
type CmdResult<T> = Result<T, String>;

#[tauri::command]
pub async fn playit_start(app: AppHandle) -> CmdResult<()> {
    playit::start(&app).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn playit_stop(app: AppHandle) -> CmdResult<()> {
    playit::stop(&app).await;
    Ok(())
}

/// The latest known tunnel state, for when the page (re)loads.
#[tauri::command]
pub fn playit_status(state: State<'_, playit::PlayitState>) -> playit::PlayitView {
    state.current_view()
}
