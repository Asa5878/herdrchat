#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;
mod history;
mod previews;
mod terminal;

use serde::Deserialize;
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{process::Command, time::timeout};

type Reply<T> = Result<T, String>;

// Launch Services does not inherit a terminal's PATH.
fn executable() -> PathBuf {
    let name = if cfg!(windows) { "herdr.exe" } else { "herdr" };
    let mut paths = vec![];
    if let Some(home) = dirs::home_dir() {
        paths.push(home.join(".local/bin"));
        paths.push(home.join(".cargo/bin"));
    }
    #[cfg(unix)]
    paths.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    paths
        .into_iter()
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
        .unwrap_or_else(|| name.into())
}

async fn run(args: &[&str], seconds: u64) -> Reply<Value> {
    let output = timeout(
        Duration::from_secs(seconds),
        Command::new(executable())
            .args(args)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "Herdr timed out. Check the pane before retrying.")?
    .map_err(|e| format!("Cannot start herdr. Check the installation. {e}"))?;
    let data: Value = serde_json::from_slice(&output.stdout).unwrap_or_default();
    if !output.status.success() || data.get("error").is_some_and(|e| !e.is_null()) {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let message = data["error"]["message"].as_str().unwrap_or(stderr.trim());
        return Err(if message.is_empty() {
            format!("Herdr failed ({})", output.status)
        } else {
            message.to_string()
        });
    }
    data.get("result")
        .cloned()
        .ok_or_else(|| "Unexpected response from herdr".into())
}

#[tauri::command]
async fn snapshot() -> Reply<Value> {
    let mut result = run(&["api", "snapshot"], 6).await?;
    if !result["snapshot"]["panes"].is_array() {
        return Err("Invalid Herdr snapshot".into());
    }
    Ok(result["snapshot"].take())
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Target {
    pane_id: String,
    terminal_id: String,
    agent: Option<String>,
    session: Option<String>,
    kind: Option<String>,
}

impl Target {
    fn check(&self, state: &Value) -> Reply<()> {
        let pane = state["panes"]
            .as_array()
            .and_then(|ps| ps.iter().find(|p| p["pane_id"] == self.pane_id));
        let current = state["agents"]
            .as_array()
            .and_then(|ps| ps.iter().find(|p| p["pane_id"] == self.pane_id));
        if self.terminal_id.is_empty()
            || self.pane_id.is_empty()
            || self.pane_id.starts_with('-')
            || self.terminal_id.starts_with('-')
            || !pane.is_some_and(|p| {
                p["terminal_id"] == self.terminal_id && p["agent"].as_str() == self.agent.as_deref()
            })
            || current.and_then(|p| p["agent_session"]["value"].as_str()) != self.session.as_deref()
            || current.and_then(|p| p["agent_session"]["kind"].as_str()) != self.kind.as_deref()
        {
            return Err("The session changed. Select the conversation again.".into());
        }
        Ok(())
    }
}

fn prompt_args<'a>(pane_id: &'a str, text: &'a str) -> [&'a str; 4] {
    ["agent", "prompt", pane_id, text]
}

#[tauri::command]
async fn prompt(target: Target, text: String) -> Reply<()> {
    if target.agent.is_none() || text.trim().is_empty() || text.len() > 100_000 {
        return Err("Choose an agent and send 1–100,000 bytes of text.".into());
    }
    target.check(&snapshot().await?)?;
    run(&prompt_args(&target.pane_id, &text), 10).await?;
    Ok(())
}

#[tauri::command]
async fn interrupt(target: Target) -> Reply<()> {
    if target.agent.is_none() {
        return Err("Select an agent first".into());
    }
    target.check(&snapshot().await?)?;
    run(&["pane", "send-keys", &target.pane_id, "Escape"], 6).await?;
    Ok(())
}

/// A message's link or file as the system should open it.
///
/// The target comes from an agent's reply, not from the person, so it is
/// checked here: web and mail links, `file://` URLs, and POSIX paths only. A
/// relative path is joined to the pane's folder, which is what the agent meant
/// by it. Anything else is refused rather than handed to the OS.
fn open_target(target: &str, cwd: &str) -> Reply<String> {
    let target = target.trim();
    if target.is_empty() || target.len() > 4096 || target.chars().any(char::is_control) {
        return Err("That is not a link or file this app can open.".into());
    }
    let lower = target.to_ascii_lowercase();
    if ["http://", "https://", "mailto:", "file://"]
        .iter()
        .any(|prefix| lower.starts_with(prefix))
    {
        return Ok(target.to_string());
    }
    let path = if let Some(rest) = target.strip_prefix("~/") {
        dirs::home_dir()
            .ok_or("Cannot find the home folder.")?
            .join(rest)
    } else if target.starts_with('/') {
        PathBuf::from(target)
    } else if !target.contains(':') && Path::new(cwd).is_absolute() {
        Path::new(cwd).join(target)
    } else {
        return Err("That is not a link or file this app can open.".into());
    };
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn open_external(target: String, cwd: Option<String>) -> Reply<()> {
    let resolved = open_target(&target, cwd.as_deref().unwrap_or(""))?;
    let name = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    let mut command = tokio::process::Command::new(name);
    #[cfg(windows)]
    command.arg(""); // explorer takes the item as its second argument
    let output = timeout(
        Duration::from_secs(5),
        command.arg(&resolved).kill_on_drop(true).output(),
    )
    .await
    .map_err(|_| "Opening it timed out.".to_string())?
    .map_err(|e| format!("Cannot open it. {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err("Cannot open it. Check that the link works or the file still exists.".into())
    }
}

// Closing a workspace stops every pane. Reject even one new or recycled pane
// since the confirmation dialog was opened.
fn check_workspace(state: &Value, id: &str, targets: &[Target]) -> Reply<()> {
    let panes: Vec<_> = state["panes"]
        .as_array()
        .ok_or("Missing panes")?
        .iter()
        .filter(|p| p["workspace_id"] == id)
        .collect();
    if id.is_empty()
        || id.starts_with('-')
        || panes.is_empty()
        || panes.len() != targets.len()
        || panes
            .iter()
            .any(|p| !targets.iter().any(|t| t.pane_id == p["pane_id"]))
    {
        return Err("Workspace changed. Select it again.".into());
    }
    for target in targets {
        target.check(state)?;
    }
    Ok(())
}

#[tauri::command]
async fn change_workspace(
    id: String,
    targets: Vec<Target>,
    action: String,
    label: Option<String>,
) -> Reply<()> {
    check_workspace(&snapshot().await?, &id, &targets)?;
    match (action.as_str(), label.as_deref().map(str::trim)) {
        ("rename", Some(name))
            if !name.is_empty() && name.len() <= 256 && !name.chars().any(char::is_control) =>
        {
            run(&["workspace", "rename", &id, "--", name], 6).await?
        }
        ("close", None) => run(&["workspace", "close", &id], 6).await?,
        _ => return Err("Invalid workspace action or name".into()),
    };
    Ok(())
}

/// herdr accepts only lowercase letters, digits, `-` and `_` in an agent name.
/// Workspace ids are base36, so they gain an uppercase letter after `w19`
/// (`w1S:p1`); lowering the whole name keeps the pane id, which is what makes
/// it unique, and is the only change the name needs.
fn chat_agent_name(pane: &str) -> String {
    format!("chat-{}", pane.replace(':', "-").to_lowercase())
}

#[tauri::command]
async fn new_chat(cwd: String, agent: String) -> Reply<String> {
    let path = PathBuf::from(&cwd);
    if !path.is_absolute() || !path.is_dir() || !matches!(agent.as_str(), "claude" | "codex") {
        return Err("Select a supported agent and an existing absolute folder.".into());
    }
    let result = run(&["workspace", "create", "--no-focus", "--cwd", &cwd], 10).await?;
    let pane = result["root_pane"]["pane_id"]
        .as_str()
        .ok_or("Workspace created without a pane")?;
    let name = chat_agent_name(pane);
    run(
        &["agent", "start", &name, "--kind", &agent, "--pane", pane],
        40,
    )
    .await
    .map_err(|e| format!("Workspace created. Open its terminal to check agent startup. {e}"))?;
    Ok(pane.to_string())
}

fn picture_type(bytes: &[u8]) -> Reply<&'static str> {
    if bytes.len() > 10 * 1024 * 1024 {
        return Err("Choose an image under 10 MiB".into());
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok("jpg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Ok("webp")
    } else {
        Err("Choose a PNG, JPEG or WebP image".into())
    }
}

#[tauri::command]
fn save_picture(request: tauri::ipc::Request<'_>) -> Reply<String> {
    use std::{fs, io::Write, time::SystemTime};
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Missing image".into());
    };
    let ext = picture_type(bytes)?;
    let dir = dirs::home_dir()
        .ok_or("Cannot find home folder")?
        .join(".cache/herdrchat/uploads");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let id = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let path = dir.join(format!("desktop-{id}.{ext}"));
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

// Exercise the packaged WebView and IPC without sending input to an agent.
fn smoke_local(window: tauri::WebviewWindow) {
    use tauri::Manager;
    let probe = r#"(() => {
      const chat = document.querySelector('aside .card .lucide-asterisk');
      if (!chat) return document.querySelector('[role=alert]') ? 'snapshot-error' : 'loading';
      if (!document.querySelector('textarea')) { chat.closest('button').click(); return 'opening'; }
      if (document.querySelector('footer [role=status]')) return 'history-error';
      return document.querySelector('.messages .start') ? 'ready' : 'reading';
    })()"#;
    let (tx, rx) = std::sync::mpsc::channel();
    for _ in 0..30 {
        let send = tx.clone();
        if window
            .eval_with_callback(probe, move |s| {
                let _ = send.send(s);
            })
            .is_err()
        {
            break;
        }
        if let Ok(state) = rx.recv_timeout(Duration::from_secs(1)) {
            println!("Local chat check {state}");
            if state.trim_matches('"') == "ready" {
                window.app_handle().exit(0);
                return;
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    window.app_handle().exit(1);
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            use tauri::Manager;
            let smoke = std::env::args().nth(1).as_deref() == Some("--smoke-local");
            let db = if smoke {
                db::in_memory()?
            } else {
                db::open(&app.path().app_data_dir()?)?
            };
            app.manage(db);
            if smoke {
                let window = app
                    .get_webview_window("main")
                    .ok_or("Missing desktop window")?;
                std::thread::spawn(move || smoke_local(window));
            }
            Ok(())
        })
        .manage(terminal::Sessions::default())
        .invoke_handler(tauri::generate_handler![
            snapshot,
            db::load_state,
            db::save_state,
            db::cache_size,
            previews::previews,
            change_workspace,
            prompt,
            interrupt,
            open_external,
            new_chat,
            save_picture,
            history::history_seed,
            history::history_sync,
            history::history_older,
            history::history_commit,
            terminal::open_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::close_terminal
        ])
        .run(tauri::generate_context!())
        .expect("launch HerdrChat");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picture_extension_comes_from_content() {
        assert_eq!(picture_type(b"\x89PNG\r\n\x1a\n").unwrap(), "png");
        assert!(picture_type(b"not an image").is_err());
    }

    #[test]
    fn chat_agent_name_stays_lowercase_for_base36_workspace_ids() {
        // `w1S` is a workspace id past `w19`, but herdr rejects uppercase in
        // an agent name; the pane id is still what keeps the name unique.
        assert_eq!(chat_agent_name("w1S:p1"), "chat-w1s-p1");
        assert_eq!(chat_agent_name("w14:p2"), "chat-w14-p2");
    }

    #[test]
    #[ignore = "requires a live local Claude session"]
    fn local_history_read_only() {
        tauri::async_runtime::block_on(async {
            let state = snapshot().await.unwrap();
            let agent = state["agents"]
                .as_array()
                .unwrap()
                .iter()
                .find(|a| a["agent"] == "claude" && a["agent_session"]["kind"] == "id")
                .expect("no local Claude session");
            let target = Target {
                pane_id: agent["pane_id"].as_str().unwrap().into(),
                terminal_id: agent["terminal_id"].as_str().unwrap().into(),
                agent: Some("claude".into()),
                kind: Some("id".into()),
                session: agent["agent_session"]["value"].as_str().map(str::to_owned),
            };
            history::sync_target(
                &db::in_memory().unwrap(),
                &target,
                "claude".into(),
                target.pane_id.clone(),
                target.session.clone().unwrap(),
                None,
            )
            .await
            .unwrap();
        });
    }

    #[test]
    fn open_target_takes_links_and_files_only() {
        assert_eq!(
            open_target(" https://herdr.dev/docs/keys ", "").unwrap(),
            "https://herdr.dev/docs/keys"
        );
        assert_eq!(open_target("mailto:a@b.c", "").unwrap(), "mailto:a@b.c");
        assert_eq!(
            open_target("file:///tmp/a.png", "").unwrap(),
            "file:///tmp/a.png"
        );
        assert_eq!(open_target("/tmp/a.png", "").unwrap(), "/tmp/a.png");
        assert_eq!(
            open_target("notes.md", "/Users/me/repo").unwrap(),
            "/Users/me/repo/notes.md"
        );
        // An agent's reply is not a trusted command line.
        assert!(open_target("javascript:alert(1)", "/tmp").is_err());
        assert!(open_target("notes.md", "").is_err());
        assert!(open_target("a\nb", "/tmp").is_err());
    }

    #[test]
    fn prompt_text_immediately_follows_the_target() {
        // herdr treats a separator here as the prompt itself.
        for text in ["测试", "--wait", "first line\n第二行"] {
            assert_eq!(&prompt_args("p", text)[..], ["agent", "prompt", "p", text]);
        }
    }

    #[test]
    fn reused_pane_is_not_the_same_chat() {
        let state = serde_json::json!({"panes":[{"pane_id":"p","terminal_id":"t","agent":"claude"}],
            "agents":[{"pane_id":"p","agent_session":{"kind":"id","value":"a"}}]});
        let mut target = Target {
            pane_id: "p".into(),
            terminal_id: "t".into(),
            agent: Some("claude".into()),
            session: Some("a".into()),
            kind: Some("id".into()),
        };
        assert!(target.check(&state).is_ok());
        target.session = Some("b".into());
        assert!(target.check(&state).is_err());
        let mut state = state;
        state["panes"][0]["workspace_id"] = "w".into();
        target.session = Some("a".into());
        assert!(check_workspace(&state, "w", std::slice::from_ref(&target)).is_ok());
        state["panes"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"workspace_id":"w","pane_id":"q"}));
        assert!(check_workspace(&state, "w", &[target]).is_err());
    }
}
