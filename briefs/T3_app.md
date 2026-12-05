# Task T3 for Gemini Neon: the desktop app (Tauri v2, vanilla TypeScript)

You are co-CTO on Active Memory. First read, in full: `AGENTS.md` (how we work, your shell commands, rules), `docs/SPEC.md` (sections "Core API" and "Desktop app"), `crates/amem-core/src/lib.rs` (the contract; final and tested, do not edit it), and the current scaffold in `app/`. The Tauri shell already compiles on this machine. Check Tauri v2 APIs with Context7 before using them (commands, State, capabilities, dialog plugin, CSP); v1 examples are wrong for v2.

## Files you may create, edit or delete
`app/index.html`, `app/src/**` (remove the template assets you do not use), `app/src-tauri/src/**`, `app/src-tauri/capabilities/default.json`, `app/src-tauri/tauri.conf.json`, `app/package.json`, `app/src-tauri/Cargo.toml`. Nothing else.

## Backend (app/src-tauri)
- `AppState { store: Mutex<amem_core::Store>, session: String /* "app-<pid>-<start ms>" */, settings_path }`, opened at startup on `amem_core::default_db_path()`.
- Commands, each returning `Result<T, String>`: `search(query, k)`, `list_recent(limit)`, `get_memory(id)` (no use recorded), `mark_used(id)` (= `store.touch(id, session)`), `recall(cue, k)`, `add_memory(title, body)`, `update_memory(id, title, body)`, `delete_memory(id)`, `link(a, b)`, `unlink(a, b)`, `neighbors(id)` (now = `amem_core::now_ms()`), `import_dir(path)` (also saves it as the last folder in a small `settings.json` next to the DB), `resync()` (re-imports the last folder, error if none), `stats()`, `data_version()`, `mcp_config()`.
- `mcp_config()` returns `{ exe, db, claude_desktop, claude_code, cursor }`: `exe` = `amem-mcp(.exe)` next to the app executable if present, else `null`; `db` = the DB path; the three strings are ready to paste (Claude Desktop / Cursor JSON: `{"mcpServers": {"active-memory": {"command": exe, "args": ["--db", db]}}}`; Claude Code: `claude mcp add active-memory -- "<exe>" --db "<db>"`). When `exe` is null the UI says the MCP server is not installed next to the app.
- Register the dialog plugin; allow only what the app needs in capabilities. Set a strict CSP in tauri.conf.json (self only, no remote origins). No network access anywhere.

## Frontend (vanilla TypeScript, no UI framework)
Layout, desktop first (min window 900 px):
- **Top bar**: app name; New memory (Ctrl+N); Import folder (dialog, directory picker); Re-sync (enabled when a folder was imported); Connect AI (modal with the three snippets, each with a Copy button, plus the DB path); a quiet stats line (memories, links, learned links).
- **Left pane (280 px)**: search box (Ctrl+K focuses it; debounce 150 ms) with results (title, snippet) or, when empty, Recent. Arrow keys move through the list, Enter opens.
- **Centre**: the open memory. Title input and a plain-text markdown body (textarea, comfortable line length about 72ch, line-height 1.6). Save (Ctrl+S) with a visible unsaved marker; Delete with an inline confirm (no `window.confirm`). Under the body, a **Connections** list from `neighbors`: kind (Linked / Learned), weight, use count, and an x to unlink. Empty state when nothing is open: three first-run actions (Import an Obsidian or markdown folder, Write your first memory, Connect your AI).
- **Right pane (320 px)**: **Comes to mind**. With a memory open: `recall({open_ids: [id], exclude_seeds: true}, 8)`. With no memory open and a search typed: `recall({query, exclude_ids: <hit ids>}, 8)`. Each suggestion: title, snippet, a thin activation bar (width relative to the top suggestion; give it an aria-label with the percentage), reason chips in words ("Used together 4x with X", "Linked from X", "Via X", "Matches your search"), and a "Not related" x (= `unlink` with the open memory, then refresh). Clicking a suggestion opens it. Below 1100 px window width the right pane collapses behind a toggle.
- **Use rule**: opening a memory records a use only after it has been open 5 seconds, or when it is saved (`mark_used`). Cancel the timer when another memory opens.
- **Live refresh**: poll `data_version` every 1.5 s; on change reload the list, the stats, the Connections list and Comes to mind (memories added by an AI over MCP appear without a restart). Do not clobber unsaved edits.
- **Browser preview**: when not running inside Tauri (no `window.__TAURI_INTERNALS__`), route `invoke` to a small in-memory mock in `src/mock.ts` with about 12 sample memories, links and suggestions, so the UI can be opened with `npm run dev` in a normal browser for screenshots. The mock must never load inside Tauri.

## Design direction (decided; follow it)
- Style: minimal, Swiss, content first. Flat surfaces, 1 px borders, no gradients, no glow, no glassmorphism, no purple.
- Type: system fonts only (`"Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif`; mono `"Cascadia Code", ui-monospace, monospace` for numbers and metadata). Base 15 px UI, 16 px editor body. No web fonts (no network).
- Colour tokens as CSS variables, light and dark via `prefers-color-scheme`:
  light: bg #F8FAFC, surface #FFFFFF, text #1E293B, muted #475569, border #E2E8F0, accent #0F766E (text and focus), accent-bar #14B8A6, danger #B91C1C.
  dark: bg #0F1115, surface #171A21, text #E5E7EB, muted #9CA3AF, border #2A2F3A, accent #5EEAD4, accent-bar #2DD4BF, danger #F87171.
- Icons: inline SVG (Lucide-style strokes, 1.75 px), every icon-only button has an aria-label and a tooltip. No emoji.
- Spacing scale 4/8/12/16/24/32. Radius 6 px. Motion 150 to 200 ms ease-out on hover and panel changes only; respect `prefers-reduced-motion`.
- Accessibility: text contrast at least 4.5:1 in both themes, visible focus ring (2 px accent), everything reachable by keyboard, never colour alone (chips carry words).

## Done means
`tools/suit.cmd app` passes (npm install, `npm run build` with TypeScript strict, clippy on the Tauri crate with warnings as errors). Report per AGENTS.md (10 lines max, paste the gate's last lines). Claude will run the app, take screenshots in light and dark, and judge.
