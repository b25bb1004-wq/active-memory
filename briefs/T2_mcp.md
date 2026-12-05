# Task T2 for Gemini Neon: the MCP server (amem-mcp)

You are co-CTO on Active Memory. First read, in full: `AGENTS.md` (how we work, your shell commands, rules), `docs/SPEC.md` (sections "Core API" and "MCP server"), and `crates/amem-core/src/lib.rs` plus `crates/amem-core/src/recall.rs` (the contract you build on; it is final and tested, do not edit it).

## Deliverable
A stdio MCP server binary in `crates/amem-mcp` that lets any MCP client (Claude Desktop, Claude Code, Cursor) use the user's Active Memory database.

## Files you may create or edit
- `crates/amem-mcp/src/**` (split into modules if it helps; keep `main.rs` small)
- `crates/amem-mcp/Cargo.toml` (it already depends on amem-core, serde, serde_json, anyhow; add nothing else unless you justify it in your report)
- `scripts/mcp_smoke.py` (new; Python standard library only)
Nothing else.

## Requirements
1. Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout. Only protocol JSON on stdout; all logs on stderr. Never panic on bad input.
2. Protocol: check the current MCP specification with Context7 before writing (initialize result shape, `protocolVersion` negotiation, `capabilities.tools`, `serverInfo`, `tools/list` with JSON Schema `inputSchema`, `tools/call` result with `content: [{type: "text", text}]` and `isError`). Handle `initialize`, `notifications/initialized` (no reply), `ping`, `tools/list`, `tools/call`. Unknown method: error -32601. Unparseable line: error -32700 with id null. A failing tool (bad id, missing argument) is a tool result with `isError: true` and a readable message, not a JSON-RPC error.
3. Database: `--db <path>`, else env `AMEM_DB`, else `amem_core::default_db_path()`. Open with `Store::open`.
4. Session id: `mcp-<clientInfo.name or "client">-<pid>-<start ms>`, set at initialize, so one AI conversation's opens wire together.
5. Tools (text content holds pretty-printed JSON):
   - `memory_search {query: string, k?: integer = 5}`: `hits` = `store.search(query, k)`; `comes_to_mind` = `store.recall(Cue { query: Some(query), exclude_ids: <hit ids>, ..Default::default() }, 5)`. Not a use.
   - `memory_open {id: integer}`: the full memory (error if missing), then `store.touch(id, session)`, then `comes_to_mind` = recall with `open_ids: [id]`, `exclude_seeds: true`, k 5.
   - `memory_add {title?: string, body: string}`: returns `{id}`. Not a use.
   - `memory_link {a: integer, b: integer}` and `memory_unlink {a: integer, b: integer}`: return `{ok: true}`.
   Write tool descriptions an AI will understand (one or two sentences each: what it does and when to call it; say that `memory_open` is what teaches the memory which notes belong together).
6. Structure the code so the request handler is a plain function testable without stdio, and write unit tests in the crate with `Store::open_in_memory()`: initialize, tools/list (5 tools, valid schemas), add + search + open round trip (open of a co-used pair shows `used_together`), missing id gives `isError`, unknown method gives -32601, garbage gives -32700.
7. `scripts/mcp_smoke.py`: start `target/debug/amem-mcp(.exe)` with `--db` pointing to a fresh temp file, run a scripted session (initialize, initialized, tools/list, add 3 memories, open two of them, search, open a missing id, unlink, a garbage line), check every reply (ids match, shapes right), print one line per check, exit non-zero on any failure, and delete the temp DB files.

## Done means
`tools/suit.cmd mcp` passes (fmt, clippy with warnings as errors, tests) and `tools/suit.cmd smoke` passes. Paste the last lines of both in your report (AGENTS.md "Report honestly", 10 lines max).
