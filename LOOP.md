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
| T2 | amem-mcp: stdio MCP server + scripts/mcp_smoke.py | Neon | T1 | PASS 2026-12-05 |
| T3 | app/: Tauri commands + three-pane UI (spec "Desktop app") | Neon | T1, shell build | TODO (shell compiling) |
| T4 | amem-bench LoCoMo arms + scripts/score.py (cluster bootstrap) | Claude | T1 | DONE (v1 flaw found, v2 scored) |
| T5 | git co-change benchmark (2 to 3 public repos) | Claude | T4 | DONE |
| T6 | dense + hybrid baselines (CPU embeddings) | Claude | T4 | TODO |
| T7 | README, EXPLAINER.md, resume line from real numbers | Claude | T2 to T6 | TODO |
| T8 | Neon final review of the whole repo | Neon | T7 | TODO |

## Round log
- 2026-12-05 19:30 | prior art + LoCoMo overlap | Claude | - | DONE | HeLa-Mem 2604.16839 and SYNAPSE 2601.02744 already publish the mechanism; LoCoMo has 8.5% pair recurrence. Vault: 10 Projects/Active Memory.md.
- 2026-12-05 20:10 | spec review | Neon (agy, xhigh) | agy quota | ACCEPTED most | docs/reviews/neon_spec_2026-12-05_raw.md. Kept: exclude_ids, via reasons, BEGIN IMMEDIATE + indices, FTS sanitising, split seed normalisation, unlink/block, add not a use, dwell-based touch, live refresh via data_version, freq + dense baselines, cluster bootstrap, cat 5 separate, git co-change benchmark, no graph view in v1. Deferred: hub penalty default (param exists, default 0, benchmark decides); embeddings in the app (BM25 cold start acknowledged).
- 2026-12-05 20:40 | T1 core | Claude | - | PASS | 11 tests (Hebbian math, window/session/self edges, mass conservation + via, exclusion + reasons, beta mixing, cascade + FTS sync, hostile search input, unlink/relink, idempotent import keeping dismissals, data_version across connections, wikilink parser); clippy -D warnings clean.
- 2026-12-05 21:05 | T2 MCP server | Neon (xhigh) | agy quota | PASS | first run died on a Context7 call (agy headless needs mcp(...) allow rules; fixed in tools/agy_settings.json). Claude reran both gates: mcp 6/6 tests, clippy clean; smoke 11/11. No stdout prints or unwraps outside tests; open = touch, search/add are not uses. Not verified: live Claude/Cursor wiring.
- 2026-12-05 21:10 | T4 LoCoMo bench v1 | Claude | - | FLAW FOUND | v1 spreading (PageRank, unlinked nodes keep mass) made learned links HURT even with oracle feedback (hebb_gold -2.0 R@10 vs bm25, 9/10 convs) because previously used (linked) memories leak mass and sink. Kept as ablation flag Params.conserve_mass and `amem-bench --v1` (reproduces byte-identical). results/locomo_v1_ppr_r10.txt.
- 2026-12-05 21:20 | T4 LoCoMo bench v2 (additive, ACT-R style) | Claude | - | DONE | R@10, 1535 q, cat 5 out, cluster bootstrap: structure +5.05 [+3.96,+6.26] 10/10 = trivial neighbour expansion +5.04 (diff +0.0001); learned links realistic feedback -0.3 ns; oracle +1.2 [+0.7,+1.7] 10/10 but = popularity (+0.4 ns). Seen-pair subset (83 q): oracle hebb +6.3*, popularity +8.3*, pairwise vs popularity -2.1 ns. Conclusion: on LoCoMo the gain is conversation structure, not learning (8.5% pair-reuse ceiling). results/locomo_v2_r10.txt, _r5.txt. Next: T5 git co-change, where reuse recurs.
- 2026-12-05 21:45 | T5 git co-change (flask 5566, fastapi 8192, ripgrep 2381 commits; history-only clones in data/repos) | Claude | - | DONE | R@10, 4008 scored commits, cluster = 200-commit block (73): learned co-use links vs popularity +22.5 [+18.8,+26.4] 73/0; vs recency +18.2 [+15.0,+21.7] 69/4; decay tau 30 d vs none +2.1 [+0.9,+3.4] (flask +3.8*, ripgrep +3.4*, fastapi -0.3 ns); 3-hop spreading vs direct -1.1 [-2.2,-0.0]. Conclusion: learning from use works where use recurs; multi-hop spreading adds nothing. results/cochange_*.txt.
- 2026-12-05 22:05 | T3 desktop app | Neon (xhigh) | agy quota | PASS (+2 inline fixes by Claude) | gate rerun: tsc strict, vite build, clippy -D warnings clean. Browser mock clicked through in Chrome DevTools, light + dark: three panes, activation bars, reason chips in words, Connections with Linked/Learned, dwell rule fired live (uses 11 -> 12 after 5 s). Fixed inline: reason chips overflowed the card (flex min-width:auto beat max-width; added min-width:0), heavy native scrollbars (thin), favicon 404. Removed unused template assets. CSP strict (self, no unsafe-inline). Not verified: real Tauri window, native folder picker, MCP config modal against a bundled exe. Screenshots docs/screenshots/.
- 2026-12-05 22:25 | T5b same-folder baseline + installer | Claude | - | DONE | same_dir R@10 33.8 (< recency 41.3); learned links vs same folder +25.7 [+22.0,+29.4], significant in each repo (flask +35.9, fastapi +18.5, ripgrep +19.8). Run-to-run noise ~0.1 pt on spread arms (HashMap float summation order). Installer: tools/build_installer.sh -> target/release/bundle/nsis/Active Memory_0.1.0_x64-setup.exe (2.4 MB), NSIS script installs amem-mcp.exe next to the app (per-user, %LOCALAPPDATA%\Active Memory). Not installed or launched on this machine. New app icon (icons/source.svg). Identifier -> dev.activememory.desktop. T6 dense baseline DEFERRED (stated in EXPLAINER).
