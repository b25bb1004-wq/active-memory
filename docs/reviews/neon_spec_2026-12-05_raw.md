## 1. Fatal Flaws & Wrong Calls

1. **`exclude_cues` spec contradiction (`Mechanism #5` vs `MCP memory_search`) [Certain]:** `Mechanism #5` says `exclude_cues` drops `open_ids`, yet `memory_search` calls `recall` with only a `query` and expects search *hit IDs* excluded. As written, `comes_to_mind` echoes the search hits. **Fix:** Replace `exclude_cues: bool` on `Cue` with `exclude_ids: Vec<i64>` (plus an optional `exclude_search_seeds: bool`).
2. **Multi-hop suggestions have empty explanations (`Mechanism #4–5`) [Certain]:** Spreading runs `steps = 3` hops, but `reasons` only inspects direct edges from seeds. Any 2–3 hop hit—the core value of spreading activation—returns `reasons: []`. **Fix:** Track each node's highest-mass predecessor during propagation and add a `"via"` reason variant naming the bridge node.
3. **SQLite multi-process deadlocks & missing indices (`Data model`, `Core API`) [Certain]:** Desktop app + 1–N MCP servers share one WAL DB. Default `BEGIN DEFERRED` transactions fail immediately with `SQLITE_BUSY` on write-upgrade despite `busy_timeout = 5s`. Also: `edges` PK `(a,b,kind)` full-scans on `WHERE b = ?`; `uses(id, session, at)` has zero indices; `memories(source)` lacks a `UNIQUE` index needed for idempotent `import_markdown_dir` updates. **Fix:** Use `BEGIN IMMEDIATE` for all writes; add indices `edges(b, a, kind)`, `uses(session, at DESC)`, `uses(id)`, and partial unique index `memories(source) WHERE source IS NOT NULL`.
4. **FTS5 crashes on raw input & query seeds drown out `open_ids` (`Mechanism #3`) [Certain]/[Likely]:** Raw queries containing `-`, `:`, `"`, `?`, `OR`, or `C++` throw FTS5 syntax errors `[Certain]`. Separately, giving 1 `open_id` weight `1.0` while 20 FTS hits sum to ~12–15 reduces the open note to <8% seed mass `[Likely]`. **Fix:** Sanitize/quote tokens inside `amem-core` with OR-fallback; normalize open-ID and query-hit seed vectors separately before mixing (`beta * a0_open + (1-beta) * a0_query`).
5. **Hub hijacking, Hebbian clique spam, and zero undo (`Mechanism #1, #4`, `MCP memory_add`, `Desktop app`) [Likely]:**
   - Unpenalized PPR incoming mass lets high-degree hub notes (e.g., Obsidian MOCs) dominate every suggestion. **Fix:** Use symmetric normalization (`D^{-1/2} W D^{-1/2}`) or degree dampening (`a_i / deg(i)^0.5`).
   - One app-wide session + `window_uses = 10` wires casual browsing into 45-edge junk cliques; `memory_add` counting as `touch` wires AI batch-adds together; clicking a suggestion reinforces itself. **Fix:** Trigger `touch` on dwell (~5–10s) or edit `[Guessing]`, never auto-wire batch `memory_add`, and add an `unlink` / suppress-edge API so users can kill bad links.
6. **BM25-only cold start (`Data model`) [Likely]:** With zero lexical overlap ("auth" vs "login"), FTS5 yields 0 seeds and spreading returns nothing. Acknowledge this explicitly in v1 (or keep an embedding hook ready in `Cue`).

---

## 2. Product: Day-2 Retention, Smallest v1 & Competitors

**What keeps users past Day 1 [Likely]:** Nobody maintains a second siloed notes app. Retention comes from **zero-migration capture + live human/AI shared state**: importing an existing Markdown/Obsidian folder (re-syncable), connecting Claude/Cursor in two clicks, and seeing AI-created/touched memories appear *live* alongside explainable, prunable associations.

**Smallest v1 adjustments:**
- **Add [Likely]:** (1) **"Not related" (×)** button on suggestions to sever/suppress bad links; (2) **Live refresh** via polling `PRAGMA data_version` (~1.5s) so MCP writes show up immediately in the desktop app; (3) **Re-sync folder** button for idempotent updates by `source` path.
- **Cut [Certain]:** Skip the interactive graph view (`neighbors` can render as a simple list/pills in v1). Skip cloud sync and LLM fact-extraction.

**Competitors:**
- **Mem0 OpenMemory [Certain]:** Offers local MCP + dashboard, per-client logs, delete controls, and vector/LLM memory. **Match:** frictionless MCP setup, client visibility (tag `uses.session` with client name), delete/prune controls. **Skip:** Docker/vector-DB/API-key stack—our single-binary + single-SQLite zero-config install is a real wedge `[Likely]`.
- **Obsidian Smart Connections [Certain]:** In-vault related-notes sidebar via local embeddings. **Match:** instant value on existing Markdown folders. **Skip:** Obsidian-only lock-in—we bridge desktop notes and multiple MCP AI clients and capture cross-vocabulary task co-usage that static embeddings miss `[Likely]`.

---

## 3. Benchmark Validity & Recurring-Use Eval

**Why reviewers will reject the current LoCoMo setup:**
1. **`hebb_gold` is an oracle, not a system [Certain]:** Feeding ground-truth test labels from prior questions inflates scores artificially; only `hebb_self` is deployable.
2. **Temporal decay is untested [Certain]:** Setting `tau` large disables decay, invalidating any claim that decay helps.
3. **Invalid statistical inference [Certain]:** Pairing/bootstrapping over 1,986 questions violates independence—questions within each of the 10 conversations share both corpus and evolving graph state. Report conversation-level paired effects / cluster bootstrap alongside question bootstrap.
4. **Category 5 (adversarial) confound [Likely]:** Unanswerable/adversarial items pollute aggregate recall and poison `hebb_self` feedback; exclude Cat 5 from recall totals and report it separately.
5. **Two missing mandatory baselines [Certain]:**
   - **Dense embeddings** (e.g., `all-MiniLM-L6-v2` or `bge-small-en-v1.5` via CPU ONNX/fastembed—embeds ~5–6k LoCoMo turns in <2 min on 12 cores) + BM25/dense hybrid (RRF). Beating BM25 alone on conversational text looks weak.
   - **Node-frequency (ACT-R base-level) baseline:** Boosting nodes by prior `uses` count without *pairwise* edges. Without it, you cannot separate pairwise Hebbian learning from plain node popularity.

**Is LoCoMo the right test? No [Certain].** At an 8.5% pair-recurrence ceiling (161/1898), LoCoMo is one-shot episodic QA, not recurring working memory. Keep LoCoMo strictly as a **non-regression & static-structure ablation**, not proof of Hebbian learning.

**Proposed extra evaluation (CPU <2h, public data) [Likely]:** **Chronological OSS Git Co-Change Benchmark** (e.g., 2–3 medium public repos like `fastapi`, `flask`, `ripgrep`; ~1k–3k commits, ~500–2k files).
- **Mapping:** Each source/doc file = a memory; static `import`/`use` statements = `link` edges; each chronological multi-file commit (real timestamp `at`) = one prequential event.
- **Tasks:** (a) *Open-one-file → predict co-changed files* (`open_ids = [f_0]`, mirrors desktop "Comes to mind"); (b) *Commit/issue text (paths stripped) → predict changed files* (mirrors MCP search). After scoring commit `t`, apply `touch_at` on modified files.
- **Why it wins:** Real recurring human co-usage (high repeat rate), real timestamps with codebase drift (actually tests finite `tau` vs `tau = ∞`), lexical mismatch (tests dense vs BM25), and runs in ~10–20 min on CPU including MiniLM embeddings. Caveat: code co-change is a proxy for developer knowledge work, not personal chat.

---

## 4. Resume Framing

> Built **Active Memory**, a local-first Rust/Tauri desktop app and stdio MCP server sharing one SQLite/FTS5 store that surfaces explainable, co-usage-learned memories across personal notes and AI clients via spreading activation, evaluated with a prequential ablation benchmark against BM25, dense embeddings, node-frequency, and static-graph baselines. `[Certain]`

*(Append the verified recall delta + cluster CI from the recurring-use benchmark once measured; report LoCoMo honestly as a structural ablation.)*

---

## 5. Work Split & Frozen Contract Needs

To build `amem-mcp` and `app/` in parallel without waiting on Claude, lock these in commit 0 (`Cargo.toml` workspace + compiling `amem-core` stub with frozen types):

1. **Missing `amem-core` functions [Certain]:**
   - `pub fn default_db_path() -> Result<PathBuf>` (single source of truth for app, MCP, and "Connect AI" config).
   - `pub fn unlink(&self, a: i64, b: i64, kind: Option<&str>) -> Result<()>` (supports UI dismiss/unlink).
   - `pub fn data_version(&self) -> Result<i64>` (`PRAGMA data_version` for cross-process UI refresh).
2. **Exact wire & type contract [Certain]:**
   - Pin `#[serde(rename_all = "snake_case")]` across all public structs.
   - Update `Cue` to `{ query: Option<String>, open_ids: Vec<i64>, exclude_ids: Vec<i64>, exclude_search_seeds: bool }`.
   - Extend `Reason.kind` with `"via"` (using `with_id`/`with_title` for the bridge node); clarify that `Edge.weight` is effective (decayed) weight at `now`; add `snippet: Option<String>` to `Suggestion`.
   - Confirm `Store: Send` and `&self` on all query/write methods (wrapped in `Mutex<Store>` in Tauri, `BEGIN IMMEDIATE` inside `amem-core`).
3. **Behavioral guarantees [Certain]:**
   - `add` does *not* implicitly `touch`; caller controls when `touch` fires.
   - `search`/`recall` never error on malformed FTS5 syntax or empty query (return `Ok(vec![])`).
   - `link(a, a)` is a clean `Ok(())` no-op; missing ID on `update`/`delete`/`touch` returns a typed or clear error.
4. **Boundary check [Certain]:** Confirm I own `app/src-tauri` (the thin Tauri command layer) as well as `app/src` so I don't wait on IPC command bindings.
