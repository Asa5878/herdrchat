use crate::{snapshot, Reply, Target};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    env,
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::UNIX_EPOCH,
};
use walkdir::WalkDir;

/** The one connection the desktop persists under. Demo never reaches this. */
const CONNECTION: &str = "local";
/** Lines a thread opens with: about a hundred bubbles once tool runs fold. */
const RECENT_LINES: usize = 300;
/** First chunk `read_window_lines` looks at; grows fourfold until it holds enough lines. */
const WINDOW_CHUNK_BYTES: u64 = 4 * 1024 * 1024;
/** A larger backlog is re-read as a bounded window instead of replayed line by line. */
const CATCH_UP_BYTES: u64 = 256 * 1024;
/** Rows a chat's cache keeps: room above what a reopen reads. */
const MAX_CACHED_MESSAGES: i64 = 500;
/** One scroll-up page, in transcript lines. */
const MAX_PAGE_LINES: usize = 1_000;
/** How long a write waits for a refresh that is between two statements. */
const DB_BUSY_MS: u64 = 5_000;
/** A line this long is dropped rather than pulled into memory. */
const MAX_WINDOW_BYTES: u64 = 16 * 1024 * 1024;

fn base(home: &Path, key: &str, default: &str) -> PathBuf {
    env::var_os(key)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(default))
}

/// Where an agent keeps the transcript of the session it reported. Exact ids
/// only: never the newest file in a project folder.
pub(crate) fn locate(home: &Path, reader: &str, kind: &str, id: &str) -> Reply<PathBuf> {
    if reader == "pi" && kind == "path" {
        let path = Path::new(id);
        if path.is_absolute()
            && path.extension().is_some_and(|ext| ext == "jsonl")
            && !path.components().any(|c| c == Component::ParentDir)
        {
            return Ok(path.to_owned());
        }
    }
    if kind != "id" || id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Waiting for a valid session ID".into());
    }
    let (roots, depth) = match reader {
        "claude" => (
            vec![base(home, "CLAUDE_CONFIG_DIR", ".claude").join("projects")],
            2,
        ),
        "codex" => {
            let dir = base(home, "CODEX_HOME", ".codex");
            (vec![dir.join("sessions"), dir.join("archived_sessions")], 5)
        }
        "pi" => (
            vec![
                base(home, "PI_CODING_AGENT_DIR", ".pi/agent").join("sessions"),
                home.join(".omp/agent/sessions"),
                home.join(".omp/profiles"),
            ],
            6,
        ),
        "grok" => (vec![base(home, "GROK_HOME", ".grok").join("sessions")], 3),
        "agy" => {
            return Ok(home
                .join(".gemini/antigravity-cli/brain")
                .join(id)
                .join(".system_generated/logs/transcript.jsonl"))
        }
        _ => return Err("Open this pane in Terminal".into()),
    };
    let exact = format!("{id}.jsonl");
    let suffix = format!("_{exact}");
    let rollout = format!("-{exact}");
    let rewind = format!("-{id}_");
    let mut found = None;
    for root in roots {
        if reader == "claude" || reader == "grok" {
            // Probe only the exact session under each project, never enumerate its files.
            for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
                let path = if reader == "claude" {
                    entry.path().join(&exact)
                } else {
                    entry.path().join(id).join("updates.jsonl")
                };
                if path.is_file() {
                    return Ok(path);
                }
            }
            continue;
        }
        for entry in WalkDir::new(root)
            .max_depth(depth)
            .into_iter()
            .flatten()
            .filter(|e| e.file_type().is_file())
        {
            let name = entry.file_name().to_string_lossy();
            let matches = if reader == "codex" {
                name.starts_with("rollout-")
                    && (name.ends_with(&rollout)
                        || (name.contains(&rewind) && name.ends_with(".jsonl")))
            } else {
                name == exact || name.ends_with(&suffix)
            };
            if matches {
                if found.as_deref().is_some_and(|other| other != entry.path()) {
                    return Err("Multiple history files match this session. Use Terminal.".into());
                }
                found = Some(entry.into_path());
            }
        }
    }
    found.ok_or_else(|| "Waiting for this session’s history file…".into())
}

/// The path `locate` found for this session, remembered in this process. A
/// cache path is only ever this one: JavaScript hands back a path to commit,
/// and a path it made up must never become a file the next sync opens.
pub(crate) fn located(home: &Path, reader: &str, kind: &str, id: &str) -> Reply<PathBuf> {
    static PATHS: LazyLock<Mutex<HashMap<String, PathBuf>>> = LazyLock::new(Mutex::default);
    let key = format!("{reader}:{kind}:{id}");
    let remembered = PATHS
        .lock()
        .ok()
        .and_then(|paths| paths.get(&key).cloned())
        .filter(|path| path.is_file());
    if let Some(path) = remembered {
        return Ok(path);
    }
    let path = locate(home, reader, kind, id)?;
    if let Ok(mut paths) = PATHS.lock() {
        if paths.len() >= 1024 {
            paths.clear();
        }
        paths.insert(key, path.clone());
    }
    Ok(path)
}

/// Codex and Pi name their session inside the file; a matching file name is
/// not enough to show it as this chat's history.
pub(crate) fn verify(file: &File, reader: &str, id: &str, kind: &str) -> Reply<()> {
    if !matches!(reader, "codex" | "pi") {
        return Ok(());
    }
    let mut lines = BufReader::new(file.take(MAX_WINDOW_BYTES)).lines();
    let mut next = || {
        lines
            .next()
            .and_then(Result::ok)
            .and_then(|line| serde_json::from_str::<Value>(&line).ok())
            .unwrap_or_default()
    };
    let mut row = next();
    if reader == "pi" && row["type"] == "title" {
        row = next()
    }
    let valid = if reader == "codex" {
        row["type"] == "session_meta" && row["payload"]["id"] == id
    } else {
        row["type"] == "session" && (kind == "path" || row["id"] == id)
    };
    if valid {
        Ok(())
    } else {
        Err("The file does not confirm this session.".into())
    }
}

// MARK: - Byte offsets and windows

struct LineWindow {
    contents: String,
    start: u64,
    end: u64,
}

/// The byte just past the file's last complete line. A line still being
/// written is left for the next poll, so a cursor always sits on a boundary.
fn line_end(file: &File, size: u64) -> Reply<u64> {
    if size == 0 {
        return Ok(0);
    }
    let mut file = file.try_clone().map_err(|e| e.to_string())?;
    let mut end = size;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let start = end.saturating_sub(buf.len() as u64);
        let len = (end - start) as usize;
        file.seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        file.read_exact(&mut buf[..len])
            .map_err(|e| e.to_string())?;
        if let Some(index) = buf[..len].iter().rposition(|b| *b == b'\n') {
            return Ok(start + index as u64 + 1);
        }
        if start == 0 {
            return Ok(0);
        }
        end = start;
    }
}

fn read_bytes(file: &File, start: u64, end: u64) -> Reply<Vec<u8>> {
    if end <= start {
        return Ok(Vec::new());
    }
    let mut file = file.try_clone().map_err(|e| e.to_string())?;
    file.seek(SeekFrom::Start(start))
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(end - start)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    Ok(bytes)
}

fn read_range(file: &File, start: u64, end: u64) -> Reply<String> {
    Ok(String::from_utf8_lossy(&read_bytes(file, start, end)?).into_owned())
}

/// Up to `lines` complete lines ending at `end`, which must be a line
/// boundary. The chunk grows until it holds more than `lines` newlines, so a
/// page is a page and not one picture per pull. UTF-8 byte offsets throughout:
/// a transcript with an emoji would otherwise drift a cursor written in UTF-16.
fn read_window_lines(file: &File, end: u64, lines: usize) -> Reply<LineWindow> {
    if end == 0 {
        return Ok(LineWindow {
            contents: String::new(),
            start: 0,
            end: 0,
        });
    }
    let lines = lines.max(1);
    let mut width = WINDOW_CHUNK_BYTES;
    loop {
        let base = end.saturating_sub(width);
        let chunk = read_bytes(file, base, end)?;
        let count = chunk.iter().filter(|b| **b == b'\n').count();
        let bounded = base == 0 || count > lines || width >= MAX_WINDOW_BYTES;
        if bounded {
            let mut start_at = 0usize;
            if count > lines {
                let mut seen = 0usize;
                for (index, byte) in chunk.iter().enumerate() {
                    if *byte == b'\n' {
                        seen += 1;
                        if seen == count - lines {
                            start_at = index + 1;
                            break;
                        }
                    }
                }
            } else if base > 0 {
                // Fewer lines than asked for in the biggest chunk we read:
                // drop the partial line the chunk starts in, never split one.
                start_at = chunk
                    .iter()
                    .position(|b| *b == b'\n')
                    .map_or(chunk.len(), |index| index + 1);
            }
            return Ok(LineWindow {
                contents: String::from_utf8_lossy(&chunk[start_at..]).into_owned(),
                start: base + start_at as u64,
                end,
            });
        }
        width = width.saturating_mul(4);
    }
}

// MARK: - Database

fn lock(db: &crate::db::Database) -> Reply<std::sync::MutexGuard<'_, Connection>> {
    let conn =
        db.0.lock()
            .map_err(|_| "The local cache is unavailable".to_string())?;
    conn.busy_timeout(std::time::Duration::from_millis(DB_BUSY_MS))
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn stored_epoch(conn: &Connection) -> i64 {
    conn.query_row(
        "SELECT value FROM settings WHERE key = 'history.epoch'",
        [],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .and_then(|value| value.parse().ok())
    .unwrap_or(0)
}

/// Where the cached window starts in the transcript, so a reopen can page
/// above it instead of re-reading the window the reader already has.
fn start_key(key: &str) -> String {
    format!("history.start.{CONNECTION}.{key}")
}

fn stored_start(conn: &Connection, key: &str) -> Option<u64> {
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        [start_key(key)],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .and_then(|value| value.parse().ok())
}

fn write_start(conn: &Connection, key: &str, value: u64) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![start_key(key), value.to_string()],
    )
}

fn clear_start(conn: &Connection, key: &str) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM settings WHERE key = ?1", [start_key(key)])
}

/// Set when trimming dropped older rows: the cached window no longer starts
/// at `history.start`, so the next sync reads a fresh window and rebuilds it.
fn rebuild_key(key: &str) -> String {
    format!("history.rebuild.{CONNECTION}.{key}")
}

fn stored_rebuild(conn: &Connection, key: &str) -> bool {
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        [rebuild_key(key)],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .is_some_and(|value| value == "1")
}

fn set_rebuild(conn: &Connection, key: &str) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, '1')
         ON CONFLICT(key) DO UPDATE SET value = '1'",
        [rebuild_key(key)],
    )
}

fn clear_rebuild(conn: &Connection, key: &str) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM settings WHERE key = ?1", [rebuild_key(key)])
}

/// What the cache knows without reading a single payload: sync runs every
/// poll and only needs the cursor, the window start and the generation.
struct CacheInfo {
    valid: bool,
    cursor: Option<i64>,
    start: Option<u64>,
    rebuild: bool,
    epoch: i64,
}

fn cache_info(conn: &Connection, key: &str, sig: &str, path: &str) -> Reply<CacheInfo> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT session_sig FROM messages WHERE connection_id = ?1 AND workspace_id = ?2 LIMIT 1",
            params![CONNECTION, key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let valid = stored.as_deref() == Some(sig);
    let cursor = if valid {
        conn.query_row(
            "SELECT consumed FROM tail_cursors
             WHERE connection_id = ?1 AND workspace_id = ?2 AND path = ?3",
            params![CONNECTION, key, path],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    } else {
        None
    };
    Ok(CacheInfo {
        valid,
        cursor,
        start: valid.then(|| stored_start(conn, key)).flatten(),
        rebuild: stored_rebuild(conn, key),
        epoch: stored_epoch(conn),
    })
}

fn cache_messages(conn: &Connection, key: &str, sig: &str) -> Reply<Vec<String>> {
    let mut stmt = conn
        .prepare(
            "SELECT payload FROM messages
             WHERE connection_id = ?1 AND workspace_id = ?2 AND session_sig = ?3
             ORDER BY seq",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![CONNECTION, key, sig], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

fn safe_path(path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    path.is_absolute()
        .then_some(path)
        .filter(|path| path.extension().is_some_and(|ext| ext == "jsonl"))
        .filter(|path| !path.components().any(|c| c == Component::ParentDir))
        .map(Path::to_path_buf)
}

/// What the thread cache holds for a chat, read before any host round-trip so
/// reopening a chat paints its messages at once.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Seeded {
    messages: Vec<Value>,
    cursor: Option<i64>,
    start_byte: Option<u64>,
    path: Option<String>,
    epoch: i64,
}

fn seed(conn: &Connection, key: &str, sig: &str) -> Reply<Seeded> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT session_sig FROM messages WHERE connection_id = ?1 AND workspace_id = ?2 LIMIT 1",
            params![CONNECTION, key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if stored.as_deref() != Some(sig) {
        return Ok(Seeded {
            messages: Vec::new(),
            cursor: None,
            start_byte: None,
            path: None,
            epoch: stored_epoch(conn),
        });
    }
    // One cursor row, not the whole table: it is only the paging anchor when
    // an older cache predates `history.start`. Sync reads the real one.
    let (path, cursor) = conn
        .query_row(
            "SELECT path, consumed FROM tail_cursors
             WHERE connection_id = ?1 AND workspace_id = ?2
             ORDER BY consumed DESC LIMIT 1",
            params![CONNECTION, key],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .map(|(path, consumed)| (Some(path), Some(consumed)))
        .unwrap_or((None, None));
    Ok(Seeded {
        messages: cache_messages(conn, key, sig)?
            .iter()
            .filter_map(|payload| serde_json::from_str(payload).ok())
            .collect(),
        cursor,
        start_byte: stored_start(conn, key),
        path,
        epoch: stored_epoch(conn),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn history_seed(
    db: tauri::State<'_, crate::db::Database>,
    cache_key: String,
    session_sig: String,
) -> Reply<Seeded> {
    let conn = lock(&db)?;
    seed(&conn, &cache_key, &session_sig)
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SaveMode {
    Replace,
    Append,
}

fn save(
    conn: &mut Connection,
    key: &str,
    sig: &str,
    path: &str,
    mode: SaveMode,
    messages: &[Value],
    start_byte: u64,
    cursor: i64,
    epoch: i64,
) -> Reply<bool> {
    if cursor < 0 || safe_path(path).is_none() {
        return Err("Invalid transcript checkpoint".into());
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    // A cleanup that ran while this read was in flight owns the cache now.
    if stored_epoch(&tx) != epoch {
        return Ok(false);
    }
    let existing: Option<String> = tx
        .query_row(
            "SELECT session_sig FROM messages WHERE connection_id = ?1 AND workspace_id = ?2 LIMIT 1",
            params![CONNECTION, key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if existing.as_deref().is_some_and(|current| current != sig) {
        // The workspace slot was reused by another session.
        tx.execute(
            "DELETE FROM messages WHERE connection_id = ?1 AND workspace_id = ?2",
            params![CONNECTION, key],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM tail_cursors WHERE connection_id = ?1 AND workspace_id = ?2",
            params![CONNECTION, key],
        )
        .map_err(|e| e.to_string())?;
        clear_start(&tx, key).map_err(|e| e.to_string())?;
        clear_rebuild(&tx, key).map_err(|e| e.to_string())?;
    }
    let start = match mode {
        SaveMode::Replace => {
            tx.execute(
                "DELETE FROM messages WHERE connection_id = ?1 AND workspace_id = ?2",
                params![CONNECTION, key],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "DELETE FROM tail_cursors WHERE connection_id = ?1 AND workspace_id = ?2",
                params![CONNECTION, key],
            )
            .map_err(|e| e.to_string())?;
            write_start(&tx, key, start_byte).map_err(|e| e.to_string())?;
            clear_rebuild(&tx, key).map_err(|e| e.to_string())?;
            0
        }
        SaveMode::Append => tx
            .query_row(
                "SELECT COALESCE(MAX(seq) + 1, 0) FROM messages
                 WHERE connection_id = ?1 AND workspace_id = ?2",
                params![CONNECTION, key],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|e| e.to_string())?,
    };
    // An append keeps the window start it already had. A cache written before
    // the setting existed keeps none: its seed falls back to the tail cursor,
    // and the next window rebuild writes the real one.
    {
        let mut insert = tx
            .prepare(
                "INSERT INTO messages
                   (connection_id, workspace_id, session_sig, message_id, seq, payload)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(connection_id, workspace_id, message_id) DO NOTHING",
            )
            .map_err(|e| e.to_string())?;
        for (index, message) in messages.iter().enumerate() {
            let id = message
                .get("id")
                .and_then(Value::as_str)
                .ok_or("A cached message has no id")?;
            insert
                .execute(params![
                    CONNECTION,
                    key,
                    sig,
                    id,
                    start + index as i64,
                    message.to_string()
                ])
                .map_err(|e| e.to_string())?;
        }
    }
    // A live tail grows without bound; keep room above what a reopen reads.
    // Dropping the oldest rows invalidates the window start, so the next
    // reopen reads a fresh window rather than paging across a gap.
    if matches!(mode, SaveMode::Append) {
        let oldest_kept: Option<i64> = tx
            .query_row(
                "SELECT seq FROM messages
                 WHERE connection_id = ?1 AND workspace_id = ?2
                 ORDER BY seq DESC LIMIT 1 OFFSET ?3",
                params![CONNECTION, key, MAX_CACHED_MESSAGES - 1],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(oldest_kept) = oldest_kept {
            tx.execute(
                "DELETE FROM messages
                 WHERE connection_id = ?1 AND workspace_id = ?2 AND seq < ?3",
                params![CONNECTION, key, oldest_kept],
            )
            .map_err(|e| e.to_string())?;
            clear_start(&tx, key).map_err(|e| e.to_string())?;
            set_rebuild(&tx, key).map_err(|e| e.to_string())?;
        }
    }
    tx.execute(
        "INSERT INTO tail_cursors (connection_id, workspace_id, path, consumed)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(connection_id, workspace_id, path)
         DO UPDATE SET consumed = excluded.consumed",
        params![CONNECTION, key, path, cursor],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn history_commit(
    db: tauri::State<'_, crate::db::Database>,
    target: Target,
    reader: String,
    cache_key: String,
    session_sig: String,
    path: String,
    mode: SaveMode,
    messages: Vec<Value>,
    start_byte: u64,
    cursor: i64,
    epoch: i64,
) -> Reply<bool> {
    let id = target.session.clone().ok_or("Waiting for a session ID")?;
    let kind = target.kind.clone().unwrap_or_default();
    let home = dirs::home_dir().ok_or("Cannot find the home folder")?;
    // Only the file Rust located for this session may become a cursor. The
    // webview's path is a claim, not authority.
    let expected =
        tauri::async_runtime::spawn_blocking(move || located(&home, &reader, &kind, &id))
            .await
            .map_err(|e| e.to_string())??;
    if expected != Path::new(&path) {
        return Ok(false);
    }
    // ponytail: one mutex for the whole local cache. Fine for one window;
    // per-chat writers if a second window ever streams at once.
    let mut conn = lock(&db)?;
    save(
        &mut conn,
        &cache_key,
        &session_sig,
        &path,
        mode,
        &messages,
        start_byte,
        cursor,
        epoch,
    )
}

// MARK: - Sync

/// One answer from the host: nothing new, a window, or the lines appended
/// since the cursor. Parsing stays in the shared TypeScript parser.
#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Sync {
    Unchanged {
        stamp: String,
        /// Where the cached window starts, when there is a cache to page above.
        start_byte: Option<u64>,
        /// The live tail's checkpoint, the paging anchor for an older cache.
        cursor: Option<u64>,
        path: String,
        epoch: i64,
    },
    Window {
        contents: String,
        start_byte: u64,
        end_byte: u64,
        truncated: bool,
        stamp: String,
        path: String,
        epoch: i64,
    },
    Append {
        contents: String,
        start_byte: u64,
        end_byte: u64,
        stamp: String,
        path: String,
        epoch: i64,
    },
}

fn read_sync(
    path: &Path,
    reader: &str,
    id: &str,
    kind: &str,
    previous: Option<String>,
    has_cache: bool,
    rebuild: bool,
    cursor: Option<i64>,
    start: Option<u64>,
    epoch: i64,
) -> Reply<Sync> {
    let path_label = path.to_string_lossy().into_owned();
    let file = File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Invalid session file".into());
    }
    let size = meta.len();
    let modified = meta
        .modified()
        .map_err(|e| e.to_string())?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let stamp = format!("{id}-{size}-{}", modified.as_nanos());
    if !rebuild && previous.as_deref() == Some(&stamp) {
        return Ok(Sync::Unchanged {
            stamp,
            start_byte: start,
            cursor: cursor.map(|cursor| cursor.max(0) as u64),
            path: path_label,
            epoch,
        });
    }
    verify(&file, reader, id, kind)?;
    let end = line_end(&file, size)?;
    if !rebuild && has_cache {
        if let Some(cursor) = cursor.filter(|cursor| *cursor >= 0) {
            let cursor = cursor as u64;
            if cursor == end {
                return Ok(Sync::Unchanged {
                    stamp,
                    start_byte: start,
                    cursor: Some(cursor),
                    path: path_label,
                    epoch,
                });
            }
            if cursor < end && end - cursor <= CATCH_UP_BYTES {
                let contents = read_range(&file, cursor, end)?;
                if !contents.is_empty() {
                    return Ok(Sync::Append {
                        contents,
                        start_byte: cursor,
                        end_byte: end,
                        stamp,
                        path: path_label,
                        epoch,
                    });
                }
                return Ok(Sync::Unchanged {
                    stamp,
                    start_byte: start,
                    cursor: Some(cursor),
                    path: path_label,
                    epoch,
                });
            }
        }
    }
    let window = read_window_lines(&file, end, RECENT_LINES)?;
    Ok(Sync::Window {
        contents: window.contents,
        start_byte: window.start,
        end_byte: window.end,
        truncated: window.start > 0,
        stamp,
        path: path_label,
        epoch,
    })
}

/// The whole sync path, for the command and the ignored live test.
///
/// The file is always the one `located` found from this session's
/// reader+kind+id; a path from the cache is never opened. Only the cursor
/// stored for that exact path is trusted.
pub(crate) async fn sync_target(
    db: &crate::db::Database,
    target: &Target,
    reader: String,
    cache_key: String,
    session_sig: String,
    previous: Option<String>,
) -> Reply<Sync> {
    target.check(&snapshot().await?)?;
    let home = dirs::home_dir().ok_or("Cannot find the home folder")?;
    let id = target.session.clone().ok_or("Waiting for a session ID")?;
    let kind = target.kind.clone().unwrap_or_default();
    let (home_for_locate, reader_for_locate, kind_for_locate, id_for_locate) =
        (home.clone(), reader.clone(), kind.clone(), id.clone());
    let path = tauri::async_runtime::spawn_blocking(move || {
        located(
            &home_for_locate,
            &reader_for_locate,
            &kind_for_locate,
            &id_for_locate,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    let path_label = path.to_string_lossy().into_owned();
    let (valid, rebuild, cursor, start, epoch) = {
        let conn = lock(db)?;
        let info = cache_info(&conn, &cache_key, &session_sig, &path_label)?;
        (
            info.valid,
            info.rebuild,
            info.cursor,
            info.start,
            info.epoch,
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        read_sync(
            &path, &reader, &id, &kind, previous, valid, rebuild, cursor, start, epoch,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn history_sync(
    db: tauri::State<'_, crate::db::Database>,
    target: Target,
    reader: String,
    cache_key: String,
    session_sig: String,
    previous: Option<String>,
) -> Reply<Sync> {
    sync_target(&db, &target, reader, cache_key, session_sig, previous).await
}

// MARK: - Older pages

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Older {
    contents: String,
    start_byte: u64,
    reached_start: bool,
}

/// A page above `before`. Checked against the live snapshot like `sync`, so a
/// pager cannot read an arbitrary path or a session this pane no longer owns.
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn history_older(
    target: Target,
    reader: String,
    before: u64,
    lines: usize,
) -> Reply<Older> {
    target.check(&snapshot().await?)?;
    let id = target.session.clone().ok_or("Waiting for a session ID")?;
    let kind = target.kind.clone().unwrap_or_default();
    let lines = lines.clamp(1, MAX_PAGE_LINES);
    tauri::async_runtime::spawn_blocking(move || {
        let home = dirs::home_dir().ok_or("Cannot find the home folder")?;
        let path = located(&home, &reader, &kind, &id)?;
        let file = File::open(&path).map_err(|e| e.to_string())?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("Invalid session file".into());
        }
        verify(&file, &reader, &id, &kind)?;
        let end = line_end(&file, meta.len())?;
        let before = before.min(end);
        if before == 0 {
            return Ok(Older {
                contents: String::new(),
                start_byte: 0,
                reached_start: true,
            });
        }
        let window = read_window_lines(&file, before, lines)?;
        Ok(Older {
            contents: window.contents,
            start_byte: window.start,
            reached_start: window.start == 0,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn db() -> crate::db::Database {
        crate::db::in_memory().unwrap()
    }

    fn message(id: &str) -> Value {
        serde_json::json!({"id": id, "role": "assistant", "segments": []})
    }

    #[test]
    fn rejects_unsafe_references() {
        for (kind, id) in [
            ("id", "../foreign"),
            ("path", "/tmp/../foreign.jsonl"),
            ("id", ""),
        ] {
            assert!(locate(Path::new("."), "pi", kind, id).is_err());
        }
    }

    #[test]
    fn validates_session_and_cuts_at_a_complete_line() {
        let path = env::temp_dir().join(format!("hc-test-{}", std::process::id()));
        let mut file = File::options()
            .create_new(true)
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        writeln!(
            file,
            r#"{{"type":"session_meta","payload":{{"id":"one"}}}}"#
        )
        .unwrap();
        file.write_all(&vec![b'x'; MAX_WINDOW_BYTES as usize])
            .unwrap();
        file.write_all("\n你好 👋\n".as_bytes()).unwrap();
        // A line still being written is not read; the next poll gets it whole.
        file.write_all("incomplete".as_bytes()).unwrap();
        let size = file.metadata().unwrap().len();
        file.rewind().unwrap();
        assert!(verify(&file, "codex", "two", "id").is_err());
        file.rewind().unwrap();
        verify(&file, "codex", "one", "id").unwrap();
        let end = line_end(&file, size).unwrap();
        let data = read_window_lines(&file, end, 10).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(data.contents, "你好 👋\n");
        assert!(data.start > 0);
        assert_eq!(data.end, end);
    }

    #[test]
    fn a_page_ends_on_a_utf8_line_boundary() {
        let path = env::temp_dir().join(format!("hc-page-{}", std::process::id()));
        let mut file = File::options()
            .create_new(true)
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        let lines: Vec<String> = (0..40).map(|n| format!("line {n} 你好 👋\n")).collect();
        file.write_all(lines.concat().as_bytes()).unwrap();
        let size = file.metadata().unwrap().len();
        file.rewind().unwrap();
        let end = line_end(&file, size).unwrap();
        let first = read_window_lines(&file, end, 10).unwrap();
        assert_eq!(first.contents.lines().count(), 10);
        // Paging back from the first page's start reaches the byte before it.
        let older = read_window_lines(&file, first.start, 10).unwrap();
        assert_eq!(older.contents, lines[20..30].concat());
        assert!(older.start > 0);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn cache_is_isolated_by_session() {
        let db = db();
        let mut conn = db.0.lock().unwrap();
        let path = "/tmp/session.jsonl";
        assert!(save(
            &mut conn,
            "w1",
            "sig-a",
            path,
            SaveMode::Replace,
            &[message("a1")],
            0,
            10,
            0
        )
        .unwrap());
        let seeded = seed(&conn, "w1", "sig-a").unwrap();
        assert_eq!(seeded.messages.len(), 1);
        assert_eq!(seeded.cursor, Some(10));
        // Another session in the same slot sees nothing.
        let other = seed(&conn, "w1", "sig-b").unwrap();
        assert!(other.messages.is_empty());
        assert_eq!(other.cursor, None);
        // The new session replaces the old rows rather than merging them.
        save(
            &mut conn,
            "w1",
            "sig-b",
            path,
            SaveMode::Replace,
            &[message("b1")],
            0,
            20,
            0,
        )
        .unwrap();
        let seeded = seed(&conn, "w1", "sig-b").unwrap();
        assert_eq!(seeded.messages.len(), 1);
        assert_eq!(seeded.messages[0]["id"], "b1");
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM messages WHERE connection_id = 'local'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn append_advances_the_cursor_and_keeps_order() {
        let db = db();
        let mut conn = db.0.lock().unwrap();
        let path = "/tmp/session.jsonl";
        save(
            &mut conn,
            "w1",
            "s",
            path,
            SaveMode::Replace,
            &[message("a")],
            5,
            10,
            0,
        )
        .unwrap();
        save(
            &mut conn,
            "w1",
            "s",
            path,
            SaveMode::Append,
            &[message("b"), message("a")],
            0,
            20,
            0,
        )
        .unwrap();
        let seeded = seed(&conn, "w1", "s").unwrap();
        assert_eq!(
            seeded
                .messages
                .iter()
                .map(|m| m["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["a", "b"]
        );
        assert_eq!(seeded.cursor, Some(20));
        // Reopening pages above the window it already has, not through it.
        assert_eq!(seeded.start_byte, Some(5));
    }

    #[test]
    fn only_the_located_paths_cursor_is_trusted() {
        let db = db();
        let mut conn = db.0.lock().unwrap();
        save(
            &mut conn,
            "w1",
            "s",
            "/tmp/session.jsonl",
            SaveMode::Replace,
            &[message("a")],
            0,
            10,
            0,
        )
        .unwrap();
        // The cache row for another path is inert: sync only reads the cursor
        // of the file Rust itself located for this session.
        let info = cache_info(&conn, "w1", "s", "/tmp/other.jsonl").unwrap();
        assert!(info.valid);
        assert_eq!(info.cursor, None);
        let info = cache_info(&conn, "w1", "s", "/tmp/session.jsonl").unwrap();
        assert_eq!(info.cursor, Some(10));
    }

    #[test]
    fn sync_metadata_does_not_read_payloads() {
        let db = db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO messages (connection_id, workspace_id, session_sig, message_id, seq, payload)
             VALUES ('local', 'w1', 's', 'a', 0, 'not json')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO tail_cursors (connection_id, workspace_id, path, consumed)
             VALUES ('local', 'w1', '/tmp/session.jsonl', 10)",
            [],
        )
        .unwrap();
        // Sync's read is the metadata only; an unreadable bubble cannot stop it.
        let info = cache_info(&conn, "w1", "s", "/tmp/session.jsonl").unwrap();
        assert_eq!(info.cursor, Some(10));
        // Seeding is the one reader that touches payloads; it skips bad ones.
        assert!(seed(&conn, "w1", "s").unwrap().messages.is_empty());
    }

    #[test]
    fn trimming_forgets_the_window_start_until_a_fresh_window() {
        let db = db();
        let mut conn = db.0.lock().unwrap();
        let path = "/tmp/session.jsonl";
        save(
            &mut conn,
            "w1",
            "s",
            path,
            SaveMode::Replace,
            &[message("first")],
            5,
            1,
            0,
        )
        .unwrap();
        assert_eq!(seed(&conn, "w1", "s").unwrap().start_byte, Some(5));

        let more: Vec<Value> = (0..MAX_CACHED_MESSAGES)
            .map(|n| message(&format!("a{n}")))
            .collect();
        save(&mut conn, "w1", "s", path, SaveMode::Append, &more, 0, 2, 0).unwrap();
        // The oldest rows are gone, so the old start would skip them.
        let info = cache_info(&conn, "w1", "s", path).unwrap();
        assert!(info.rebuild);
        assert_eq!(info.start, None);
        let seeded = seed(&conn, "w1", "s").unwrap();
        assert_eq!(seeded.start_byte, None);

        // The next full window rebuilds the cache and its start, clearing the flag.
        save(
            &mut conn,
            "w1",
            "s",
            path,
            SaveMode::Replace,
            &[message("window")],
            40,
            50,
            0,
        )
        .unwrap();
        let info = cache_info(&conn, "w1", "s", path).unwrap();
        assert!(!info.rebuild);
        assert_eq!(info.start, Some(40));
    }

    #[test]
    fn a_clear_stops_an_inflight_refresh_from_repopulating() {
        let db = db();
        let mut conn = db.0.lock().unwrap();
        let epoch = stored_epoch(&conn);
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .unwrap();
        tx.execute("DELETE FROM messages", []).unwrap();
        tx.execute("DELETE FROM tail_cursors", []).unwrap();
        tx.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('history.epoch', ?1)",
            [(epoch + 1).to_string()],
        )
        .unwrap();
        tx.commit().unwrap();
        // The refresh read the old epoch; its write belongs to a cache that is gone.
        assert!(!save(
            &mut conn,
            "w1",
            "s",
            "/tmp/session.jsonl",
            SaveMode::Replace,
            &[message("stale")],
            0,
            10,
            epoch
        )
        .unwrap());
        assert!(seed(&conn, "w1", "s").unwrap().messages.is_empty());
        // The refreshed thread reads the new epoch and saves normally.
        assert!(save(
            &mut conn,
            "w1",
            "s",
            "/tmp/session.jsonl",
            SaveMode::Replace,
            &[message("fresh")],
            0,
            20,
            epoch + 1
        )
        .unwrap());
        assert_eq!(seed(&conn, "w1", "s").unwrap().messages.len(), 1);
    }
}
