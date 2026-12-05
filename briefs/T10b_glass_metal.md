# Task T10b for Gemini Neon: graphite-lime glass and metal theme, plus a mini graph fix

T10 (Live wire) passed Claude's checks. The operator then said the colour scheme is ugly and asked for "glassy, metallic", and picked **Graphite lime**. Replace the teal palette completely and give the surfaces a frosted-glass and brushed-metal finish. Keep every behaviour, id, animation and the reduced-motion rule from T10.

Read `AGENTS.md` first. Files you may edit: `app/index.html`, `app/src/**`, `app/tests/**`. No backend changes, no new dependencies, no network assets. Every shell command in the foreground. Read and write only files inside this repo: anything outside it is auto-denied in headless mode and ends your run with no output.

## 1. Palette (tokens in `styles.css`; remove every old teal value: #0F766E, #14B8A6, #5EEAD4, #2DD4BF, #E6F4F1, #142B2B and any other teal or green-blue left over)
- **Dark:** base #0E0F11. Ambient glows behind the glass: lime #A3E635 at about 16 percent opacity (large radial, upper left), green #22C55E at about 10 percent (lower right), a faint cool-grey glow at the centre. Glass panes rgba(24,26,29,.58). Inner cards rgba(255,255,255,.035). Text #F2F4F0, muted #A1A79C. Accent #C6F432 (lime) for text, lines, focus ring and fills on dark. Linked edges and quiet lines in graphite #5B6168.
- **Light:** base #EEF1EA. Glows: mint #DDF7C8 (upper left), soft lime #ECFCCB (lower right). Glass panes rgba(255,255,255,.64). Text #15171A, muted #4B5249. Accent fills and lines #A3E635 or #84CC16, but **accent text on light must be #3F6212** (lime text on white fails contrast).
- **Primary button (New) in both themes:** lime fill with near-black text #0E0F11 (contrast about 15:1).
- All text at least 4.5:1 on the glass as composited over its brightest glow. No purple, no gradient text.

## 2. Glass
- The ambient glows are static radial gradients on the window background (no looping animation).
- The three panes, the top bar field, the command palette and the toast: `backdrop-filter: blur(28px) saturate(140%)` over the glass colour. Do not put backdrop-filter on list rows or cards (cost); they use the translucent card fill.
- Frosted grain: an inline SVG `feTurbulence` noise as a `data:` URI background layer on the panes at 3 to 4 percent opacity (the CSP allows `img-src data:`).

## 3. Metal
- **Machined edges:** every pane, the palette, the top field and the cards get a 1px gradient hairline edge, light at the top left and fading toward the bottom right (dark: rgba(255,255,255,.18) to rgba(255,255,255,.03); light: rgba(255,255,255,.9) to rgba(0,0,0,.06)). Build it with a `::before` pseudo-element using `padding: 1px`, a linear-gradient background and `mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude`. Do not use the padding-box/border-box background trick: it leaks through translucent glass.
- **Sheen:** a soft top highlight on each pane (linear-gradient from rgba(255,255,255,.06) at the top to transparent at 35 percent, plus inset 0 1px 0 rgba(255,255,255,.08)).
- **Buttons:** ghost icon buttons get the machined edge. The primary lime button gets a vertical metallic gradient (#D4FF4A to #B5E31F), an inset top highlight, and on hover a one-time diagonal light sweep across it (600 ms, no loop, skipped under reduced motion).
- **Graph and mini graph:** nodes are brushed-graphite discs (radial gradient silver-grey to graphite, with a thin light rim). The open note and comes-to-mind rings are lime. Learned edges are lime with a subtle glow (`drop-shadow` of at most 4px at about 35 percent); linked edges graphite. Bars and progress fills lime with a slight metallic gradient.

## 4. Mini graph layout fix (in `app/src/graph.ts` `layoutMiniGraph`)
Symptom in the real app: the strongest suggestions bunch together on the right, hugging the centre node, labels collide, and the left half is empty. Cause: the angle advances in rank order (`rank * 2π / k`), so ranks 1 to 3 are angular neighbours, and the radius blend `0.1 + 0.9 * distBlend` puts the strongest at 10 percent of the radius. Change: angle = `angleOffset + rank * 2.39996` (golden angle, so consecutive ranks are far apart) and blend = `0.45 + 0.55 * distBlend`. Keep "higher activation sits closer". Add a test in `app/tests/graph.test.mjs`: with 7 suggestions at 296×170, every pair of nodes is at least 30px apart and every node is at least 28px from the centre.

## Done means
`tools/suit.cmd apptest` and `tools/suit.cmd app` pass. Report at most 10 lines. Claude will judge screenshots in dark and light, the motion frames and the reduced-motion check again.
