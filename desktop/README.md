# HerdrChat Desktop

Tauri 2, Rust and React. The desktop app starts on the local Herdr server. Choose **Computers → Demo** to explore without touching a real agent. The browser preview always starts on Demo. It cannot run commands.

From `desktop/`, install Node 22.12 or newer, Rust and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/), then run the following commands.

```sh
npm ci
npm run tauri -- dev
```

For a standalone Mac app run `npm run tauri -- build --bundles app`. Open `src-tauri/target/release/bundle/macos/HerdrChat Desktop.app`. For other desktop platforms build on the target OS with `npm run tauri -- build`. Local mode requires the `herdr` executable and running server on that platform. The app also looks in `~/.local/bin`, `~/.cargo/bin` and the standard Homebrew paths. SSH connections are not yet supported.

## Everyday use

- Start in **Spaces**. Select its title for **Agents**, including Working and Recently. The list, search, activity, titles, previews, unread markers and layout geometry use the same `src/lib` functions as the mobile app. Click a workspace card to see its tabs and open a pane.
- Right-click a row or press Shift+F10 for pin, mute, layout, rename and close. **Closing stops every process in that workspace**, not just one agent. Demo renames and closes are in memory only. Mute hides the local unread dot without marking the conversation read; desktop notifications and phone sync are not part of this version.
- Return sends, Shift+Return inserts a newline. Change this in Settings to use Command-Return or Ctrl-Return instead. Attach one PNG, JPEG or WebP up to 10 MiB. Sending saves a copy in `~/.cache/herdrchat/uploads` and passes its path to the local agent. The terminal attaches privately to the selected pane and never requests takeover. Drafts are in memory until switching hosts or quitting.
- A conversation opens from its session-stamped cache, then polls complete transcript lines by UTF-8 byte offset. Scroll up for older pages. If a session cannot be verified, use Terminal. No file is chosen by folder recency.

## Local data

The native app uses `herdrchat.db` in the Tauri app data directory (`~/Library/Application Support/dev.herdr.chat.desktop/` on macOS). Rust and Expo use the same `src/lib/schema.json` migrations, **not the same database file**. Settings are global to this install; conversation data is separate for local and Demo. The browser preview stores Demo preferences and history of sent prompts in browser storage only.

SQLite holds plaintext message payloads, byte cursors, activity snippets, pins, mutes, read markers and the last 50 distinct sent prompts per host. **Settings → Storage** shows message payload bytes and clears messages or sent prompts separately. It does not delete original transcripts or uploaded images. Reading conversations can populate the cache again.

## Checks

```sh
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npx playwright install chromium
npm test
```

With Chrome installed, use `CHROME_CHANNEL=chrome npm test` instead of downloading Chromium. To verify local read access with a running Claude session, run `cargo test --manifest-path src-tauri/Cargo.toml local_history_read_only -- --ignored`. This reads a session window without printing its content. The optional `local_batch_read_only` test times two batch reads on live Claude sessions without printing any text (`-- --ignored --nocapture`). After a Mac build, run `"src-tauri/target/release/bundle/macos/HerdrChat Desktop.app/Contents/MacOS/herdrchat-desktop" --smoke-local` to open the first local conversation in a test window and exit when its history loads. This requires a running agent with readable history. For the optional Maestro web flow, start `npm run dev` and run `maestro test ../.maestro/regression/desktop/tablet.yaml` in another terminal.
