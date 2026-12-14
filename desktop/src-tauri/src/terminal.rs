use crate::{executable, snapshot, Reply, Target};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::{
    io::{Read, Write},
    sync::Mutex,
};
use tauri::{ipc::Channel, State};

struct Session {
    id: u32,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

impl Drop for Session {
    fn drop(&mut self) {
        // This child is only the private attach client, never the agent itself.
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub(crate) struct Sessions(Mutex<Option<Session>>);

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 1000),
        rows: rows.clamp(1, 500),
        ..Default::default()
    }
}

#[tauri::command]
pub(crate) async fn open_terminal(
    sessions: State<'_, Sessions>,
    target: Target,
    cols: u16,
    rows: u16,
    output: Channel<Vec<u8>>,
) -> Reply<()> {
    target.check(&snapshot().await?)?;
    let mut command = CommandBuilder::new(executable());
    command.args(["terminal", "attach", &target.terminal_id]);
    command.env("TERM", "xterm-256color");
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let mut slot = sessions.0.lock().map_err(|e| e.to_string())?;
    if slot.is_some() {
        return Err("Another terminal is still connected. Retry after closing it.".into());
    }
    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|e| e.to_string())?;
    *slot = Some(Session {
        id: output.id(),
        master: pair.master,
        writer,
        child,
    });
    std::thread::spawn(move || {
        let mut buffer = [0; 16384];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if output.send(buffer[..n].to_vec()).is_err() {
                        return;
                    }
                }
            }
        }
        let _ = output.send(Vec::new());
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn write_terminal(sessions: State<Sessions>, id: u32, text: String) -> Reply<()> {
    let mut slot = sessions.0.lock().map_err(|e| e.to_string())?;
    let session = slot.as_mut().filter(|s| s.id == id).ok_or("Disconnected")?;
    session
        .writer
        .write_all(text.as_bytes())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn resize_terminal(
    sessions: State<Sessions>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Reply<()> {
    let slot = sessions.0.lock().map_err(|e| e.to_string())?;
    if let Some(session) = slot.as_ref().filter(|s| s.id == id) {
        session
            .master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn close_terminal(sessions: State<Sessions>, id: u32) -> Reply<()> {
    let mut slot = sessions.0.lock().map_err(|e| e.to_string())?;
    if slot.as_ref().is_some_and(|s| s.id == id) {
        slot.take();
    }
    Ok(())
}
