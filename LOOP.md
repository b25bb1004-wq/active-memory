# LOOP.md: board and round log (read after AGENTS.md and docs/SPEC.md)

Goal: an installable Active Memory desktop app + MCP server, with an honest benchmark, fit for the operator's resume (see SPEC "Honest position").
Team: Claude (core, bench, integration, judge, commits) and Gemini Neon `gemini-4-neon-xhigh` via agy (MCP server, app UI, reviews). Operator rule 2026-12-05: "it does all, build it together, u guys are CTO".
Budget: about 600k Claude tokens for the whole build (no Claude subagents planned); Neon runs on agy quota. Max 2 retries per task, then escalate.
Constraints: CPU only while Dendrite CL holds the GPU; CARGO_BUILD_JOBS=4 (RAM); no GitHub repo or push without the operator's yes.

## Neon harness (same rules as Claude)
- Instructions: `AGENTS.md` (the fable-loop method, rules, gates). Skills readable via `--add-dir ~/claude-home/skills (as an absolute path)`.
- Docs: Context7 MCP registered in agy (`agy mcp list`), same server Claude uses.
- Shell: `tools/suit.cmd <ping|core|mcp|smoke|app|tauri-info>`, allowed exactly by `tools/agy_settings.json` (agy print mode only accepts exact command strings).
- Call: `agy -p "$(cat briefs/<task>.md)" --model gemini-4-neon-xhigh --mode accept-edits --settings tools/agy_settings.json --add-dir ~/claude-home/skills (as an absolute path) --print-timeout 60m`, from the repo root.

## Board
| ID | Task | Owner | Needs | State |
|---|---|---|---|---|
| T1 | amem-core: store, FTS, Hebbian, activation, import, unlink, data_version + 11 tests | Claude | - | PASS 2026-12-05 (11/11, clippy clean) |
| T2 | amem-mcp: stdio MCP server + scripts/mcp_smoke.py | Neon | T1 | TODO |
| T3 | app/: Tauri commands + three-pane UI (spec "Desktop app") | Neon | T1, shell build | TODO (shell compiling) |
| T4 | amem-bench LoCoMo arms + scripts/score.py (cluster bootstrap) | Claude | T1 | TODO |
| T5 | git co-change benchmark (2 to 3 public repos) | Claude | T4 | TODO |
| T6 | dense + hybrid baselines (CPU embeddings) | Claude | T4 | TODO |
| T7 | README, EXPLAINER.md, resume line from real numbers | Claude | T2 to T6 | TODO |
| T8 | Neon final review of the whole repo | Neon | T7 | TODO |

## Round log
- 2026-12-05 19:30 | prior art + LoCoMo overlap | Claude | - | DONE | HeLa-Mem 2604.16839 and SYNAPSE 2601.02744 already publish the mechanism; LoCoMo has 8.5% pair recurrence. Vault: 10 Projects/Active Memory.md.
- 2026-12-05 20:10 | spec review | Neon (agy, xhigh) | agy quota | ACCEPTED most | docs/reviews/neon_spec_2026-12-05_raw.md. Kept: exclude_ids, via reasons, BEGIN IMMEDIATE + indices, FTS sanitising, split seed normalisation, unlink/block, add not a use, dwell-based touch, live refresh via data_version, freq + dense baselines, cluster bootstrap, cat 5 separate, git co-change benchmark, no graph view in v1. Deferred: hub penalty default (param exists, default 0, benchmark decides); embeddings in the app (BM25 cold start acknowledged).
- 2026-12-05 20:40 | T1 core | Claude | - | PASS | 11 tests (Hebbian math, window/session/self edges, mass conservation + via, exclusion + reasons, beta mixing, cascade + FTS sync, hostile search input, unlink/relink, idempotent import keeping dismissals, data_version across connections, wikilink parser); clippy -D warnings clean.
