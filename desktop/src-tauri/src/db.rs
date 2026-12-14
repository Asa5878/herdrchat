use crate::Reply;
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::Path, sync::Mutex};
use tauri::State;

pub struct Database(pub Mutex<Connection>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Schema {
    tables: Vec<String>,
    activity_columns: BTreeMap<String, String>,
    completion: Vec<String>,
}

fn migrate(db: &mut Connection) -> rusqlite::Result<()> {
    let schema: Schema =
        serde_json::from_str(include_str!("../../../src/lib/schema.json")).expect("bundled schema");
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA secure_delete=ON;",
    )?;
    let tx = db.transaction()?;
    tx.execute_batch(&schema.tables.join("\n"))?;
    for (name, definition) in schema.activity_columns {
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('chat_activity') WHERE name=?)",
            [&name],
            |r| r.get::<_, bool>(0),
        )? {
            tx.execute_batch(&format!(
                "ALTER TABLE chat_activity ADD COLUMN {name} {definition}"
            ))?;
        }
    }
    tx.execute_batch(&schema.completion.join("\n"))?;
    tx.commit()
}

pub fn in_memory() -> rusqlite::Result<Database> {
    let mut db = Connection::open_in_memory()?;
    migrate(&mut db)?;
    Ok(Database(Mutex::new(db)))
}

pub fn open(dir: &Path) -> Result<Database, Box<dyn std::error::Error>> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let mut db = Connection::open(dir.join("herdrchat.db"))?;
    migrate(&mut db)?;
    Ok(Database(Mutex::new(db)))
}

fn load(db: &Connection, host: &str) -> rusqlite::Result<Value> {
    let settings = db
        .prepare(
            "SELECT key,value FROM settings WHERE key NOT GLOB 'history.*' OR key='history.epoch'",
        )?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    let prefs = db
        .prepare(
            "SELECT workspace_id, session_sig, pinned_at, muted
                           FROM chat_prefs WHERE connection_id=?",
        )?
        .query_map([host], |r| {
            let key = r.get::<_, String>(0)?;
            Ok((
                key,
                json!({
                    "sessionSig": r.get::<_, String>(1)?,
                    "pinnedAt": r.get::<_, Option<i64>>(2)?,
                    "muted": r.get::<_, bool>(3)?
                }),
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let reads = db
        .prepare(
            "SELECT workspace_id, session_sig, opened_at
                           FROM thread_reads WHERE connection_id=?",
        )?
        .query_map([host], |r| {
            let key = r.get::<_, String>(0)?;
            Ok((
                key,
                json!({
                    "sessionSig": r.get::<_, String>(1)?,
                    "openedAt": r.get::<_, i64>(2)?
                }),
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let prompts = db
        .prepare("SELECT text FROM prompts WHERE connection_id=? ORDER BY created_at DESC")?
        .query_map([host], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let activity = db
        .prepare(
            "SELECT workspace_id, pane_id, session_sig, activity_at, completed_at,
                                    status, completion_seq, activity_stamp, title, last_message
                             FROM chat_activity WHERE connection_id=?",
        )?
        .query_map([host], |r| {
            Ok(Activity {
                connection_id: host.to_owned(),
                workspace_id: r.get(0)?,
                pane_id: r.get(1)?,
                session_sig: r.get(2)?,
                activity_at: r.get(3)?,
                completed_at: r.get(4)?,
                status: r.get(5)?,
                completion_seq: r.get(6)?,
                activity_stamp: r.get(7)?,
                title: r.get(8)?,
                last_message: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(
        json!({"settings":settings,"prefs":prefs,"reads":reads,"prompts":prompts,"activity":activity}),
    )
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    connection_id: String,
    workspace_id: String,
    pane_id: String,
    session_sig: Option<String>,
    activity_at: i64,
    completed_at: Option<i64>,
    status: String,
    completion_seq: Option<i64>,
    activity_stamp: String,
    title: Option<String>,
    last_message: Option<String>,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Setting {
        key: String,
        value: String,
    },
    Pref {
        key: String,
        session_sig: String,
        pinned_at: Option<i64>,
        muted: bool,
    },
    Read {
        key: String,
        session_sig: String,
        opened_at: i64,
    },
    Activity {
        rows: Vec<Activity>,
    },
    Prompt {
        text: String,
        at: i64,
    },
    ClearPrompts,
    ClearMessages,
}

fn save(db: &mut Connection, host: &str, change: Change) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    match change {
        Change::Setting { key, value } => {
            tx.execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                params![key, value],
            )?;
        }
        Change::Pref {
            key,
            session_sig,
            pinned_at,
            muted,
        } => {
            if pinned_at.is_none() && !muted {
                tx.execute("DELETE FROM chat_prefs WHERE connection_id=? AND workspace_id=? AND session_sig=?",params![host,key,session_sig])?;
            } else {
                tx.execute("INSERT OR REPLACE INTO chat_prefs(connection_id,workspace_id,session_sig,pinned_at,muted) VALUES(?,?,?,?,?)",params![host,key,session_sig,pinned_at,muted])?;
            }
        }
        Change::Read {
            key,
            session_sig,
            opened_at,
        } => {
            tx.execute("INSERT OR REPLACE INTO thread_reads(connection_id,workspace_id,session_sig,opened_at) VALUES(?,?,?,?)",params![host,key,session_sig,opened_at])?;
        }
        Change::Activity { rows } => {
            let mut stmt = tx.prepare(
                "INSERT OR REPLACE INTO chat_activity
                 (connection_id, workspace_id, pane_id, session_sig, activity_at, completed_at,
                  status, completion_seq, activity_stamp, title, last_message)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            )?;
            for row in rows {
                if row.connection_id != host {
                    return Err(rusqlite::Error::InvalidParameterName("connectionId".into()));
                }
                stmt.execute(params![
                    host,
                    row.workspace_id,
                    row.pane_id,
                    row.session_sig,
                    row.activity_at,
                    row.completed_at,
                    row.status,
                    row.completion_seq,
                    row.activity_stamp,
                    row.title,
                    row.last_message
                ])?;
            }
        }
        Change::Prompt { text, at } => {
            tx.execute(
                "INSERT OR REPLACE INTO prompts(connection_id,text,created_at) VALUES(?,?,?)",
                params![host, text, at],
            )?;
            tx.execute("DELETE FROM prompts WHERE connection_id=?1 AND text NOT IN (SELECT text FROM prompts WHERE connection_id=?1 ORDER BY created_at DESC LIMIT 50)",[host])?;
        }
        Change::ClearPrompts => {
            tx.execute("DELETE FROM prompts WHERE connection_id=?", [host])?;
        }
        Change::ClearMessages => {
            if host == "local" {
                tx.execute(
                    "DELETE FROM settings WHERE key GLOB 'history.start.local.*' OR key GLOB 'history.rebuild.local.*'",
                    [],
                )?;
                tx.execute("INSERT INTO settings(key,value) VALUES ('history.epoch','1') ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1",[])?;
            }
            tx.execute("DELETE FROM messages WHERE connection_id=?", [host])?;
            tx.execute("DELETE FROM tail_cursors WHERE connection_id=?", [host])?;
            tx.execute(
                "UPDATE chat_activity SET last_message=NULL WHERE connection_id=?",
                [host],
            )?;
        }
    }
    tx.commit()
}

impl Database {
    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Reply<T> {
        let mut db = self.0.lock().map_err(|_| "Database unavailable")?;
        f(&mut db).map_err(|e| e.to_string())
    }
}
#[tauri::command]
pub async fn load_state(db: State<'_, Database>, host: String) -> Reply<Value> {
    db.with(|c| load(c, &host))
}
#[tauri::command]
pub async fn save_state(db: State<'_, Database>, host: String, change: Change) -> Reply<()> {
    db.with(|c| save(c, &host, change))
}
#[tauri::command]
pub async fn cache_size(db: State<'_, Database>, host: String) -> Reply<i64> {
    db.with(|c| c.query_row("SELECT coalesce(sum(length(CAST(payload AS BLOB))),0) FROM messages WHERE connection_id=?",[host],|r|r.get(0)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_retains_preferences_and_only_repairs_old_completions_once() {
        let mut c = Connection::open_in_memory().unwrap();
        migrate(&mut c).unwrap();
        c.execute_batch("ALTER TABLE chat_activity DROP COLUMN title; ALTER TABLE chat_activity DROP COLUMN last_message;
            DELETE FROM settings; INSERT INTO settings VALUES ('listMode','agents');
            INSERT INTO chat_activity VALUES('local','w','p','s',5,5,'done',1,'a');").unwrap();
        migrate(&mut c).unwrap();
        assert_eq!(
            load(&c, "local").unwrap()["activity"][0]["completedAt"],
            Value::Null
        );
        c.execute("UPDATE chat_activity SET completed_at=5", [])
            .unwrap();
        migrate(&mut c).unwrap();
        let state = load(&c, "local").unwrap();
        assert_eq!(state["activity"][0]["completedAt"], 5);
        assert_eq!(state["settings"]["listMode"], "agents");
    }
    #[test]
    fn restart_and_clear_are_host_scoped() {
        let dir = std::env::temp_dir().join(format!("herdr-db-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let db = open(&dir).unwrap();
        for change in [
            json!({"kind":"setting","key":"themePreference","value":"dark"}),
            json!({"kind":"read","key":"w","sessionSig":"s","openedAt":5}),
            json!({"kind":"pref","key":"w","sessionSig":"s","pinnedAt":1,"muted":true}),
            json!({"kind":"prompt","text":"test","at":1}),
        ] {
            db.with(|c| save(c, "local", serde_json::from_value(change).unwrap()))
                .unwrap();
        }
        drop(db);
        let mut c = open(&dir).unwrap().0.into_inner().unwrap();
        let state = load(&c, "local").unwrap();
        assert_eq!(state["settings"]["themePreference"], "dark");
        assert_eq!(state["prefs"][0][1]["muted"], true);
        assert_eq!(state["reads"][0][1]["openedAt"], 5);
        assert_eq!(state["prompts"][0], "test");
        assert_eq!(load(&c, "demo").unwrap()["prefs"], json!([]));
        save(&mut c, "local", Change::ClearPrompts).unwrap();
        assert_eq!(load(&c, "local").unwrap()["prompts"], json!([]));
        c.execute_batch("INSERT INTO messages VALUES ('local','w','s','m',0,'hello'),('demo','w','s','m',0,'hi');
            INSERT INTO tail_cursors VALUES ('local','w','file',5);
            INSERT INTO settings VALUES ('history.start.local.w','1');").unwrap();
        save(&mut c, "local", Change::ClearMessages).unwrap();
        let after = load(&c, "local").unwrap();
        assert_eq!(after["settings"]["history.epoch"], "1");
        assert!(after["settings"]["history.start.local.w"].is_null());
        assert_eq!(after["reads"], state["reads"]);
        assert_eq!(
            c.query_row("SELECT connection_id FROM messages", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "demo"
        );
        assert_eq!(
            c.query_row("SELECT count(*) FROM tail_cursors", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        drop(c);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
