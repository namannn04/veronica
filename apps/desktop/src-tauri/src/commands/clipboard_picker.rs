use tauri::{AppHandle, Manager, State};
use veronica_core::ClipboardHistory;

use super::{fail, CommandResult};
use crate::state::AppState;

#[derive(serde::Serialize)]
pub(crate) struct ClipboardPickerRow {
    id: u64,
    preview: String,
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "Tauri deserializes command arguments by value"
)]
pub(crate) fn clipboard_picker_list(
    state: State<'_, AppState>,
    query: String,
) -> CommandResult<Vec<ClipboardPickerRow>> {
    let history = ClipboardHistory::load(&state.directories.clipboard_db()).map_err(fail)?;
    Ok(history
        .search(&query)
        .into_iter()
        .map(|entry| ClipboardPickerRow {
            id: entry.id,
            preview: entry.preview(),
        })
        .collect())
}

#[tauri::command]
pub(crate) async fn clipboard_picker_copy(app: AppHandle, id: u64) -> CommandResult<()> {
    let path = app.state::<AppState>().directories.clipboard_db();
    let history = ClipboardHistory::load(&path).map_err(fail)?;
    let text = history
        .get(id)
        .ok_or_else(|| "This clipboard entry is no longer available".to_string())?;
    veronica_system::selection::write(&text.text)
        .await
        .map_err(fail)?;
    Ok(())
}
