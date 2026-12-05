You are co-CTO with Claude on "Active Memory", an installable desktop app + MCP server. The operator (a student building a resume project) wants: a separate app a user installs and uses as active memory, for themselves and their AI tools. Use no tools: do not read files or run commands; everything you need is below. Reply in plain markdown.

Facts already established (verified today):
- Prior art: HeLa-Mem (arXiv 2604.16839, ACL 2026) = Hebbian co-activation + decay + spreading activation for LLM agent memory on LoCoMo; SYNAPSE (arXiv 2601.02744) = spreading activation + lateral inhibition + temporal decay on LoCoMo; ACT-R base-level + spreading activation (1990s); Obsidian Smart Connections; Mem0 OpenMemory is a local memory app for MCP clients.
- LoCoMo check: in question order only 161 of 1898 gold evidence pairs (8.5%) were co-used by an earlier question; 96 of 423 multi-evidence questions have any such pair; 77 of 423 have contiguous evidence.
- Machine: Windows 11, Rust 1.100 MSVC pinned per project, Node 26, 12 cores, ~13 GB RAM free, GPU busy with another job (CPU only).

Critique the spec below as a hard-nosed CTO. Tag claims [Certain]/[Likely]/[Guessing]. Sections:
1. Fatal flaws or wrong calls in architecture, mechanism or data model (be specific: which line, what instead).
2. Product: what would make a user keep using it after day 1, and what the smallest v1 must have. What does Mem0 OpenMemory / Smart Connections already do that we must match or deliberately skip?
3. Benchmark validity: confounds in the arms, anything that would make a reviewer reject the numbers, missing baseline (for example dense embeddings), and whether LoCoMo is the right test given the 8.5% ceiling. Propose one extra evaluation that tests "learns from use" where use actually recurs, runnable on CPU in under 2 hours with public data.
4. Resume framing: the one-line claim that is true and strong.
5. Work split: you will build the MCP server crate (amem-mcp) and the Tauri frontend (app/) against the core API contract; Claude builds amem-core, amem-bench and integration and judges. Say what you need in the contract to build your parts without waiting.
Keep it under 1200 words.

=== SPEC ===
# Active Memory: spec v1 (2026-12-05)

## What it is
A desktop app (Windows first, Tauri v2) plus an MCP server that gives a person, and the AI tools they use, an **active memory**: when you open or search one memory, related memories "come to mind" on their own, the way one thought pulls up others.

The difference from a notes app or a vector store: related memories are found by **spreading activation** over a graph, and the graph **learns from use**. Memories you open together get a stronger link (Hebbian: fire together, wire together), and links you stop using fade.

Local-first: one SQLite file on the user's machine, no network, no account.

## Honest position (prior art)
The mechanism is published: HeLa-Mem (arXiv 2604.16839, ACL 2026) does Hebbian co-activation, decay and spreading activation for LLM agent memory; SYNAPSE (arXiv 2601.02744) does spreading activation with decay; ACT-R (1990s) had use-based strength, decay and spreading from context. Our contribution is (1) an installable product that a person and their AI clients share, with explanations of why each memory came to mind, and (2) a benchmark ablation that separates learned links from conversation structure. We never claim to have invented the mechanism.

## Layout (Cargo workspace, toolchain pinned to stable MSVC in rust-toolchain.toml)
```
crates/amem-core   library: store, search, graph, activation, Hebbian learning, markdown import
crates/amem-mcp    binary: MCP server over stdio (JSON-RPC 2.0), uses amem-core on the same DB file
crates/amem-bench  binary: LoCoMo retrieval benchmark (writes JSON lines; scored by scripts/score.py)
app/               Tauri v2 desktop app, vanilla TypeScript + Vite frontend, src-tauri uses amem-core
docs/              SPEC.md (this), EXPLAINER.md (one page, how it works and why the numbers are what they are)
```

## Data model (SQLite, WAL mode, foreign keys on)
- `memories(id INTEGER PK, title TEXT, body TEXT, source TEXT NULL, created_at INT ms, updated_at INT ms, uses INT default 0)`
- `memories_fts` FTS5 table over (title, body), kept in sync by triggers; search ranks with bm25().
- `edges(a INT, b INT, kind TEXT CHECK(kind IN ('link','hebb')), weight REAL, count INT, last_at INT ms, PRIMARY KEY(a,b,kind))`. Stored once per unordered pair with a < b; treated as undirected.
- `uses(id INT, session TEXT, at INT ms)`: every open by the app or an AI client.

## Core API (amem-core, the contract other crates build on)
All types derive `serde::Serialize` (and `Deserialize` where they are inputs). Errors: `anyhow::Result`.
```rust
pub struct Store { /* rusqlite::Connection */ }
impl Store {
    pub fn open(path: &Path) -> Result<Store>;           // create schema if missing, WAL, busy_timeout 5 s
    pub fn open_in_memory() -> Result<Store>;
    pub fn add(&self, title: &str, body: &str, source: Option<&str>) -> Result<i64>;
    pub fn update(&self, id: i64, title: &str, body: &str) -> Result<()>;
    pub fn delete(&self, id: i64) -> Result<()>;         // also deletes its edges and uses
    pub fn get(&self, id: i64) -> Result<Option<Memory>>;
    pub fn list_recent(&self, limit: usize) -> Result<Vec<MemorySummary>>;
    pub fn search(&self, query: &str, k: usize) -> Result<Vec<Hit>>;
    pub fn link(&self, a: i64, b: i64) -> Result<()>;    // static 'link' edge, weight 1.0
    pub fn touch(&self, id: i64, session: &str) -> Result<()>;            // = touch_at(now)
    pub fn touch_at(&self, id: i64, session: &str, now: i64) -> Result<()>;
    pub fn recall(&self, cue: &Cue, k: usize) -> Result<Vec<Suggestion>>; // = recall_at(now)
    pub fn recall_at(&self, cue: &Cue, k: usize, now: i64) -> Result<Vec<Suggestion>>;
    pub fn neighbors(&self, id: i64, now: i64) -> Result<Vec<Edge>>;      // for the graph view
    pub fn import_markdown_dir(&self, dir: &Path) -> Result<ImportReport>;
    pub fn stats(&self) -> Result<Stats>;
    pub fn params(&self) -> &Params; pub fn set_params(&mut self, p: Params);
}
pub struct Memory { pub id: i64, pub title: String, pub body: String, pub source: Option<String>, pub created_at: i64, pub updated_at: i64, pub uses: i64 }
pub struct MemorySummary { pub id: i64, pub title: String, pub updated_at: i64, pub uses: i64 }
pub struct Hit { pub id: i64, pub title: String, pub snippet: String, pub score: f64 }   // score: higher is better
pub struct Cue { pub query: Option<String>, pub open_ids: Vec<i64>, pub exclude_cues: bool }
pub struct Suggestion { pub id: i64, pub title: String, pub activation: f64, pub reasons: Vec<Reason> }
pub struct Reason { pub kind: String /* "linked" | "used_together" | "matches_search" */, pub with_id: Option<i64>, pub with_title: Option<String>, pub count: Option<i64> }
pub struct Edge { pub other: i64, pub other_title: String, pub kind: String, pub weight: f64, pub count: i64 }
pub struct ImportReport { pub added: usize, pub updated: usize, pub links: usize, pub skipped: usize }
pub struct Stats { pub memories: i64, pub links: i64, pub hebb_edges: i64, pub uses: i64 }
pub struct Params { pub eta: f64, pub tau_days: f64, pub window_min: f64, pub window_uses: usize, pub alpha: f64, pub steps: usize, pub w_link: f64, pub w_hebb: f64, pub seed_hits: usize }
// defaults: eta 0.2, tau_days 30, window_min 30, window_uses 10, alpha 0.5, steps 3, w_link 1.0, w_hebb 1.0, seed_hits 20
```

## Mechanism (exact, so the benchmark and the explainer match the code)
1. **Hebbian update** (`touch_at`): record the use; for each distinct other memory j used in the same session within `window_min` minutes (at most the last `window_uses` uses), update the `hebb` edge: `w = w_old * exp(-(now - last_at) / tau)`, then `w = w + eta * (1 - w)`, `count += 1`, `last_at = now`. Weights stay in (0, 1]. No self edges.
2. **Effective weight** at time now: link edges `w_link * weight`; hebb edges `w_hebb * weight * exp(-(now - last_at)/tau)`. Edges of both kinds between the same pair add up.
3. **Seeds** `a0`: each open id gets 1.0; if a query is given, its top `seed_hits` FTS hits get `score / max_score` (bm25 flipped so higher is better). Normalise `a0` to sum 1.
4. **Spreading** (personalised PageRank, `steps` iterations): `a = alpha * a0 + (1 - alpha) * P^T a`, where P is the effective weight matrix row-normalised over each node's neighbours. Nodes with no edges keep their mass (self-loop). Only the subgraph reachable within `steps` hops from the seeds is loaded.
5. **Output**: rank by `a`. If `exclude_cues`, drop the open ids (the app shows search hits separately). Every suggestion carries reasons: the strongest direct edges from a seed (`linked`, `used_together` with count), or `matches_search` when it was a search seed.

## MCP server (amem-mcp)
- stdio JSON-RPC 2.0, MCP protocol: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`. Hand-written with serde_json (no SDK), logs to stderr only.
- DB path: `--db <path>`, else env `AMEM_DB`, else the same default the app uses (`%APPDATA%/active-memory/memory.db`; on macOS/Linux the platform data dir).
- Session id: one per server process (`mcp-<pid>-<start ms>`), so an AI's opens in one conversation wire together.
- Tools:
  - `memory_search {query, k=5}` → hits plus `comes_to_mind` (recall with the query as cue, exclude hit ids, k=5). Does not count as use.
  - `memory_open {id}` → full memory plus `comes_to_mind` (recall from this id). Counts as use (touch).
  - `memory_add {title, body}` → new id. Counts as use.
  - `memory_link {a, b}` → static link.
- Results as MCP text content holding pretty JSON.

## Desktop app (app/, Tauri v2)
- Three panes: left = search box + results / recent list; centre = the open memory (title and body editable, save, delete); right = **Comes to mind** panel: suggestions with an activation bar and reason chips ("used together 4x with X", "linked from Y"). Clicking one opens it, which is a use.
- Top bar: New memory, Import folder (markdown or Obsidian vault; `[[wikilinks]]` become links), Connect AI (shows the MCP config JSON for Claude Desktop / Claude Code / Cursor with the real exe and DB paths, copy button), stats.
- Light and dark theme from the OS setting; calm, readable, no neon glow. Keyboard: Ctrl+K search, Ctrl+N new, Esc back to search.
- The app session id is one per app run.
- Tauri commands mirror the core API (`search`, `open_memory` = get + touch + recall, `add_memory`, `update_memory`, `delete_memory`, `recall`, `list_recent`, `import_dir`, `stats`, `neighbors`, `mcp_config`).

## Benchmark (amem-bench, LoCoMo)
- Each conversation turn (`dia_id` like `D1:3`) is one memory, text `"<speaker>: <text>"`. Questions in file order are the stream; 10 conversations, 1986 questions. Evidence ids are split on spaces and semicolons; malformed ones dropped and counted.
- Metric: evidence recall@k (k = 5 and 10) and full recall (all evidence in top k), per category (1 multi-hop, 2 temporal, 3 open-domain, 4 single-hop, 5 adversarial). Every arm returns exactly k items.
- Arms: `bm25`; `bm25_adj` (top hits interleaved with their neighbouring turns until k); `spread_adj` (spreading over adjacency links only); `hebb_gold` (spreading over Hebbian edges learned from earlier questions' gold evidence, no adjacency); `spread_adj_hebb_gold`; `spread_adj_hebb_self` (feedback = the arm's own top 3, realistic). Time = question index (one step per question, tau large) so decay does not dominate.
- Prequential: question q is answered before its own feedback is applied (assert in code). Hebbian arms run over 5 question orders (file order and 4 shuffles).
- Scoring: `scripts/score.py`, paired bootstrap over questions, plus per-conversation agreement. A claim needs the CI to exclude 0 and most conversations to agree.
- Known ceiling, measured before building: only 161 of 1898 gold evidence pairs (8.5%) were co-used by an earlier question, so learned links can help at most a small part of LoCoMo.

## Quality bar (each item is checked, not assumed)
1. `cargo test -p amem-core` passes, including: Hebbian update math, decay, no self edges, PPR mass conserved, exclude_cues, delete cascades, FTS sync after update, wikilink import.
2. `cargo clippy --workspace -- -D warnings` clean.
3. MCP server answers a scripted stdio session (initialize, tools/list, add, search, open) with valid JSON-RPC; tested by `scripts/mcp_smoke.py`.
4. Desktop app builds (`npm run tauri build`) and runs; the flow import, search, open, comes-to-mind, edit works, checked by screenshots in light and dark theme.
5. Benchmark runs end to end on CPU, writes per-question results, the scorer prints a table with CIs; prequential assert holds.
6. README with install, MCP setup and the benchmark table with real numbers; EXPLAINER.md one page.
7. No personal data in the repo; no network calls in the app or server.
