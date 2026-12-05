# Task T9 for Gemini Neon: reading view, visible learning, session trail, cleanups, graph view

You are co-CTO on Active Memory and you built the app in T3. First read `AGENTS.md` (method, rules, your shell commands), `docs/SPEC.md` (section "Desktop app"), `crates/amem-core/src/lib.rs` (the contract; do not edit it), and the current `app/src/**` and `app/src-tauri/src/lib.rs`. Check any Tauri v2 API with Context7. Every shell command in the foreground; print mode ends when you go idle.

## Files you may create or edit
`app/index.html`, `app/src/**`, `app/tests/**`, `app/src-tauri/src/**`. Nothing else. No new npm or cargo dependencies.

## 1. Reading view
- Opening an existing memory shows it rendered (read mode). An Edit button, the E key (when focus is not in a text field), or a double-click on the text switches to the existing title input and textarea. Save (Ctrl+S) returns to read mode; Esc leaves edit mode through the existing unsaved-changes guard. New memories open in edit mode.
- Renderer: new pure module `app/src/markdown.ts`, `export function renderMarkdown(src: string, titleToSkip?: string): string` returning HTML. No DOM access. Supports ATX headings (`#` to `###`, emitted as h2 to h4), paragraphs, `-`/`*`/`1.` lists (one level), `>` quotes, fenced code blocks, inline code, `**bold**`, `*italic*`, `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]`, `[label](url)`, `---`. If the first line is a heading equal to `titleToSkip` (trimmed, case-insensitive) it is dropped, so the title is not shown twice.
- **Safety (critical):** imported notes are untrusted and this webview can call the backend. HTML-escape all source text before adding any markup; never pass source through raw. Emit only h2, h3, h4, p, ul, ol, li, blockquote, pre, code, strong, em, hr, span, button. The only attribute taken from source is `data-title` on wikilinks (escaped). `[label](url)` becomes `<span class="ext-link" title="URL">label</span>`: no navigation (the app has no opener, and navigating would replace the app). Images render as their alt text.
- Wikilinks render as `<button type="button" class="wikilink" data-title="...">text</button>`. A delegated click handler resolves the title with a new command `memory_by_title(title) -> Option<MemorySummary>` (case-insensitive exact title match, in `app/src-tauri/src/lib.rs`): open it if found, else start a new draft in edit mode with that title prefilled.
- Tests `app/tests/markdown.test.mjs` (`node:test`, import `../src/markdown.ts`): `<script>`, `<img src=x onerror=...>`, quotes inside `[[...]]` and link titles, a `javascript:` URL, all wikilink forms, the heading skip, code-block content left unformatted, emphasis inside code, empty input.

## 2. Make learning visible
When a use is recorded (5 s dwell or save, i.e. `mark_used`), compare the open memory's learned edges before (from the last Connections load) and after (`neighbors`). For each learned edge that is new or whose count rose, show in the existing status toast: `Learned: <A> ↔ <B> (used together Nx)`; when several change at once, one toast: `Learned 3 links from this session`. Polite live region; no animation under reduced motion.

## 3. Session trail
A thin row at the top of the centre pane: "This session" then chips for memories that had a use recorded in this app session, oldest to newest, horizontally scrollable, each clickable. Chips older than 30 minutes are muted, with the tooltip "Older than 30 min: no longer links with new uses". An info icon with the tooltip "Notes used within 30 minutes of each other get linked." Hidden when empty.

## 4. Cleanups
- `export function plainSnippet(text: string, title: string): string` in `markdown.ts` (tested): drops a leading heading equal to the title and markdown symbols (`#`, `*`, backticks, `[[a|b]]` becomes b, `[[a]]` becomes a). Use it for Comes to mind cards and search results.
- Connections: one row per other memory. When both kinds exist, show both chips ("Linked" and "Learned 0.74 · 6x") with one unlink x (unlink already removes every edge of the pair).
- Right pane subtitle: "From your links and what you use together" (replaces "Spreading activation").
- Activation bars: no visible percentage text; keep the bar and its aria-label with the percentage.

## 5. Graph view
- A "Graph" toggle in the top bar (`aria-pressed`). In graph mode the centre pane shows the graph; the left list and the right pane stay.
- New command `graph(focus: Option<i64>, limit: usize) -> { nodes: [{id, title, uses}], edges: [{a, b, kind: "linked"|"learned", weight}] }` in `lib.rs`, built from existing Store calls (`neighbors`, `list_recent`, `get`). With focus: the focus memory plus everything within 2 hops, capped at `limit`. Without focus: up to `limit` memories with the most uses and the edges among them. Default limit 120 (SVG is right up to about 100 to 150 nodes). Merge both kinds of edge between one pair into one edge record per kind.
- Layout in a pure module `app/src/graph.ts`: deterministic force-directed layout (Fruchterman-Reingold, fixed seed, about 300 iterations, computed once, not animated). Tests in `app/tests/graph.test.mjs`: same input gives the same positions; no two nodes share a position; all positions finite.
- SVG rendering: circle radius from sqrt(uses); labels for the focus node and the 20 most used (others on hover and focus); linked edges solid in a muted token, learned edges in the accent-bar token with opacity from weight; the open memory filled with accent; its Comes to mind suggestions ringed in accent. Pan by dragging the background, zoom with the wheel and +/- buttons, a Fit button. Click a node: open it in reading view and leave graph mode. Shift-click: recentre the graph on it. Scope switch: "Around this note" / "Most used".
- Accessibility (graphs are high risk): nodes focusable (`tabindex=0`, `role=button`, `aria-label` "title, N uses, M links"), Enter opens; the left list stays the non-visual path; no transitions under reduced motion.
- Live refresh: on a `data_version` change in graph mode, refetch and relayout, starting from the previous positions.

## Design
Follow the tokens and rules already in `styles.css`: minimal and flat, 1 px borders, no glow, no gradients, no purple, text contrast at least 4.5:1, visible focus ring, light and dark from the OS. Extend `src/mock.ts` with `graph` and `memory_by_title` so the browser preview keeps working.

## Done means
`tools/suit.cmd apptest` passes with the new tests and `tools/suit.cmd app` passes. Report at most 10 lines per AGENTS.md. Claude will drive the real app over WebView2 remote debugging and judge screenshots in light and dark.
