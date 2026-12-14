use crate::{history, snapshot, Reply, Target};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    time::UNIX_EPOCH,
};

#[derive(Deserialize)]
pub struct Request {
    target: Target,
    reader: String,
    previous: Option<String>,
}
#[derive(Serialize)]
pub struct Window {
    stamp: String,
    contents: String,
}

// Match TranscriptStore.latestMessages. Never send unchanged tails across IPC.
fn window(
    mut file: File,
    reader: &str,
    id: &str,
    kind: &str,
    previous: Option<&str>,
) -> Option<Window> {
    let meta = file.metadata().ok()?;
    if !meta.is_file() {
        return None;
    }
    let modified = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let stamp = format!("{reader}:{kind}:{id}:{}:{modified}", meta.len());
    if previous == Some(&stamp) {
        return None;
    }
    history::verify(&file, reader, id, kind).ok()?;
    let start = meta.len().saturating_sub(48_000);
    file.seek(SeekFrom::Start(start.saturating_sub(1))).ok()?;
    let mut bytes = Vec::new();
    file.take(48_001).read_to_end(&mut bytes).ok()?;
    let first = if start == 0 {
        0
    } else {
        bytes.iter().position(|b| *b == b'\n')? + 1
    };
    let end = bytes.iter().rposition(|b| *b == b'\n')?;
    let contents = String::from_utf8_lossy(bytes.get(first..end)?).into_owned();
    Some(Window { stamp, contents })
}

fn read(home: &Path, request: Request) -> Option<Window> {
    let target = request.target;
    let id = target.session.as_deref()?;
    let kind = target.kind.as_deref()?;
    let reader = &request.reader;
    let path = history::located(home, reader, kind, id).ok()?;
    window(
        File::open(path).ok()?,
        reader,
        id,
        kind,
        request.previous.as_deref(),
    )
}

#[tauri::command]
pub async fn previews(requests: Vec<Request>) -> Reply<HashMap<String, Window>> {
    // A single fresh snapshot validates the entire batch, including the PTY
    // identity of each pane. A stale or missing file only skips its own row.
    let state = snapshot().await?;
    tauri::async_runtime::spawn_blocking(move || {
        let home = dirs::home_dir().ok_or("No home directory")?;
        let mut result = HashMap::new();
        for request in requests {
            let key = request.target.pane_id.clone();
            if request.target.check(&state).is_err() || result.contains_key(&key) {
                continue;
            }
            if let Some(tail) = read(&home, request) {
                result.insert(key, tail);
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires live local sessions"]
    fn local_batch_read_only() {
        tauri::async_runtime::block_on(async {
            let state = snapshot().await.unwrap();
            let batch = |known: &HashMap<String, Window>| {
                state["agents"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|a| a["agent"] == "claude" && a["agent_session"]["kind"] == "id")
                    .map(|a| Request {
                        reader: "claude".into(),
                        previous: known
                            .get(a["pane_id"].as_str().unwrap())
                            .map(|w| w.stamp.clone()),
                        target: Target {
                            pane_id: a["pane_id"].as_str().unwrap().into(),
                            terminal_id: a["terminal_id"].as_str().unwrap().into(),
                            agent: Some("claude".into()),
                            session: a["agent_session"]["value"].as_str().map(str::to_owned),
                            kind: Some("id".into()),
                        },
                    })
                    .collect::<Vec<_>>()
            };
            let start = std::time::Instant::now();
            let requests = batch(&HashMap::new());
            let n = requests.len();
            let windows = previews(requests).await.unwrap();
            println!(
                "{} of {n} preview windows in {:?}",
                windows.len(),
                start.elapsed()
            );
            assert!(!windows.is_empty());
            let start = std::time::Instant::now();
            let changed = previews(batch(&windows)).await.unwrap();
            println!("{} changed windows in {:?}", changed.len(), start.elapsed());
        });
    }

    #[test]
    fn ignores_partial_utf8_and_unchanged_windows() {
        let path = std::env::temp_dir().join(format!("preview-{}.jsonl", std::process::id()));
        let mut f = File::options()
            .write(true)
            .create_new(true)
            .open(&path)
            .unwrap();
        use std::io::Write;
        writeln!(f, "{}\n新消息 👋", "🙂".repeat(15000)).unwrap();
        f.write_all(&[0xf0, 0x9f]).unwrap();
        let read = |previous| {
            window(
                File::open(&path).unwrap(),
                "claude",
                "session",
                "id",
                previous,
            )
        };
        let first = read(None).unwrap();
        assert_eq!(first.contents, "新消息 👋");
        assert!(read(Some(&first.stamp)).is_none());
        std::fs::remove_file(path).unwrap();
    }
}
