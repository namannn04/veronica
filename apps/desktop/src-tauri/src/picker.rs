use anyhow::{Context, Result};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use veronica_system::selection::{SHELL_ACTION_BUS, SHELL_ACTION_INTERFACE, SHELL_ACTION_PATH};

pub(crate) const EMOJI_LABEL: &str = "emoji-picker";

#[derive(Clone, Copy)]
pub(crate) enum Picker {
    Emoji,
    Clipboard,
}

impl Picker {
    fn label(self) -> &'static str {
        match self {
            Self::Emoji => EMOJI_LABEL,
            Self::Clipboard => "clipboard-picker",
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Emoji => "Veronica Emoji Picker",
            Self::Clipboard => "Veronica Clipboard Picker",
        }
    }
}

pub(crate) fn open(app: &AppHandle, picker: Picker) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = open_inner(&app, picker).await {
            tracing::warn!(target: "veronica", "cannot open {}: {error:#}", picker.title());
        }
    });
}

async fn open_inner(app: &AppHandle, picker: Picker) -> Result<()> {
    let shell = zbus::Connection::session().await.ok();
    let prepared = if let Some(shell) = &shell {
        shell_call(shell, "PreparePicker", picker.title())
            .await
            .is_ok()
    } else {
        false
    };

    let handle = app.clone();
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(show(&handle, picker));
    })?;
    receive.await??;

    if let Some(shell) = shell.filter(|_| prepared) {
        let _ = shell_call(&shell, "PresentPicker", picker.title()).await;
    }
    Ok(())
}

async fn shell_call(shell: &zbus::Connection, method: &str, title: &str) -> zbus::Result<()> {
    shell
        .call_method(
            Some(SHELL_ACTION_BUS),
            SHELL_ACTION_PATH,
            Some(SHELL_ACTION_INTERFACE),
            method,
            &(title, std::process::id()),
        )
        .await?;
    Ok(())
}

fn show(app: &AppHandle, picker: Picker) -> Result<()> {
    let window = if let Some(window) = app.get_webview_window(picker.label()) {
        window
    } else {
        WebviewWindowBuilder::new(
            app,
            picker.label(),
            WebviewUrl::App(format!("index.html?surface={}", picker.label()).into()),
        )
        .title(picker.title())
        .inner_size(440.0, 500.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .visible(false)
        .center()
        .build()
        .context("cannot create the picker window")?
    };
    window.unminimize()?;
    window.show()?;
    window.set_focus()?;
    Ok(())
}
