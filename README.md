# Active Memory

A local memory for you and your AI. Open a note and related notes come to mind on their own, ranked by the links you made and by what you have used together, with the reason shown in words.

![Active Memory, light theme](docs/screenshots/app_light.png)

- **Desktop app** (Windows, Tauri v2): search on the left, the open memory in the middle, *Comes to mind* on the right with activation bars and reasons ("Used together 4x with X", "Linked from X"). Import an Obsidian or markdown folder; `[[wikilinks]]` become links.
- **MCP server** (`amem-mcp`): Claude Desktop, Claude Code or Cursor can search, open, add and link memories. What the AI opens counts as use, so you and your assistant train the same memory.
- **Local only**: one SQLite file, full-text search, no network, no account.

How it works, and what the benchmarks did and did not show: [docs/EXPLAINER.md](docs/EXPLAINER.md) (one page).

## Install (Windows)
Build the installer (below), run `Active Memory_0.1.0_x64-setup.exe`, open the app and import a folder or write a memory. No release is published yet.

**Connect your AI:** the app's *Connect AI* button shows ready-to-paste snippets. For Claude Code, with the default per-user install (Command Prompt syntax):

```
claude mcp add active-memory -- "%LOCALAPPDATA%\Active Memory\amem-mcp.exe" --db "%APPDATA%\active-memory\memory.db"
```

MCP tools: `memory_search`, `memory_open` (records a use and returns what comes to mind), `memory_add`, `memory_link`, `memory_unlink` ("not related": removes the edge and stops it being relearned).

## Build from source
Needs Rust (the pinned stable MSVC toolchain installs itself from `rust-toolchain.toml`), Node 20+, and the MSVC build tools with the Windows SDK.

```
bash tools/build_installer.sh        # release amem-mcp as a sidecar + NSIS installer
cargo test -p amem-core -p amem-mcp  # 12 core tests, 6 MCP tests
python scripts/mcp_smoke.py          # scripted stdio MCP session (11 checks)
cd app && npm install && npm run dev # UI in a browser with an in-memory mock
```

## Benchmarks
Recall@10 (share of the needed items found in the top 10). Brackets are 95% confidence intervals from a bootstrap over clusters (conversations, or blocks of 200 commits), and the last column counts clusters where the arm won/lost/tied. Raw scores: `results/`.

**Git co-change** (flask, fastapi, ripgrep; 4008 commits replayed in order; open one file of a commit, predict the others, learning only from earlier commits):

| Ranking | R@10 | vs learned links |
|---|---|---|
| Same folder, then recent | 33.8 | |
| Most often changed | 36.9 | |
| Most recently changed | 41.3 | |
| Learned co-use links | 59.4 | +22.5 [+18.8, +26.4] over most often, 73/0/0 |
| Learned links + 30-day fading | **61.6** | +2.1 [+0.9, +3.4] over no fading |
| Learned links + 3-hop spreading | 58.3 | -1.2 [-2.3, -0.1] vs direct only |

**LoCoMo** (10 long chat histories, 1535 questions, adversarial category excluded):

| Ranking | R@10 | vs keyword search |
|---|---|---|
| BM25 keyword search | 59.0 | |
| + neighbouring turns | 64.0 | +5.0 [+3.1, +7.3], 10/0/0 |
| + spreading over neighbouring turns | 64.1 | +5.1 [+4.0, +6.3], 10/0/0 |
| + learned links, realistic feedback | 58.7 | -0.3 [-0.8, +0.2] |
| + learned links, perfect feedback | 60.2 | +1.2 [+0.7, +1.7], but popularity alone gives +0.8 |

Reading: learning from use pays off where use repeats (a codebase), not where it rarely does (only 8.5% of LoCoMo's needed turn pairs were ever used together earlier). Multi-hop spreading added nothing in either benchmark. The first spreading design (personalised PageRank) made used memories sink and scored -2.0 with perfect feedback; it is kept as `amem-bench --v1` so the failure reproduces exactly.

Reproduce: `cargo run --release -p amem-bench` (LoCoMo, data in `data/locomo/locomo10.json`), `cargo run --release -p amem-bench --bin cochange -- --repo <git clone> --name <label>`, then `python scripts/score.py <jsonl> [--compare cochange]`.

## Layout
`crates/amem-core` memory store, learning and recall (the contract is `src/lib.rs`) · `crates/amem-mcp` MCP stdio server · `crates/amem-bench` benchmarks · `app/` desktop app · `docs/SPEC.md` exact spec · `LOOP.md` build log.

## Prior art and credits
Hebbian memory graphs for LLM agents (HeLa-Mem, arXiv 2604.16839), spreading activation over agent memory (SYNAPSE, arXiv 2601.02744), ACT-R declarative memory, and co-change mining (Zimmermann et al., ICSE 2004) came first; this project is an installable tool plus an honest ablation, not a new mechanism.

Idea and direction: Arnav Yadav. Code written with AI pair programmers (Claude and Gemini), every change reviewed against the tests and benchmarks above.

License: MIT.
