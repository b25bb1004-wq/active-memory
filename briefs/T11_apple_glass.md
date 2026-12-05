# Task T11 for Gemini Neon: a complete Apple-style Liquid Glass build

The operator rejected the neural-fibre background (removed; the code is in a git stash, do not restore it) and asked for "a complete glassy build based on Apple UI". Rebuild the look on Apple's Liquid Glass language (macOS Tahoe / iOS 26), starting from the committed T10b build. Keep every behaviour, id, test and the motion system; **Palette: Apple default** (operator's pick; graphite lime is out, remove every lime and graphite value): clear glass over a soft macOS-style wallpaper; accent = system blue in one `--accent` token family: filled buttons #0071E3 with white text (4.6:1), lines and rings #0A84FF (dark) / #007AFF (light), accent text #0A84FF on dark and #0062CC on light.

Read `AGENTS.md` first. Files you may edit: `app/index.html`, `app/src/**`, `app/tests/**`. No backend changes, no new dependencies, no network assets. Every shell command in the foreground. Read and write only files inside this repo: anything outside it is auto-denied and ends your run with no output.

## Principles (from Apple's guidance)
- **Everything is glass** (operator: "I don't want a solid plane"). Floating glass: the left sidebar, the centre reading and editing pane, the right inspector (Comes to mind), the toolbar capsules, the command palette, the toast, popovers. The centre pane uses a denser content glass (light rgba(255,255,255,.62), dark rgba(28,28,32,.58), blur 24px) so long text stays readable.
- **Glass needs something behind it.** The window background is a static wallpaper: soft macOS-style flowing waves of blue #2E6FD8, teal #3FB6C6 and sand #E9D8B4 (dark theme: deeper, dimmer versions of the same waves over #0B1020) with a gentle vignette (CSS gradients only, no animation). Never put an opaque background directly behind glass.
- **Shapes:** capsules for every button, chip, search field and segmented control; concentric radii (sidebar and inspector 22px, cards inside them 14px, inset 8px from the window edges, floating with a soft depth shadow).
- **Group, don't scatter:** Graph, Import, Re-sync and Connect AI sit in one shared glass capsule (icon buttons inside one pill); "New" is a separate prominent capsule (system blue #0071E3 fill with a glass rim, white text); search is its own capsule, centred.

## Material recipe (web)
- Control glass: `background: rgba(255,255,255,.34)` light / `rgba(30,30,34,.36)` dark, `backdrop-filter: blur(20px) saturate(180%)` (add `brightness(1.04)` light, `brightness(.92)` dark).
- Specular rim: a `::before` masked 1.5px edge (mask-composite exclude, as in T10b), brightest along the top edge (light rgba(255,255,255,.85), dark rgba(255,255,255,.32)) fading to about .06 on the sides and bottom. Inner light: `inset 0 1px 1px rgba(255,255,255,.35), inset 0 -1px 1px rgba(0,0,0,.08)`. Depth: `0 10px 36px rgba(0,0,0,.16)` light, `.45` dark.
- **Interactive glass** (buttons, capsules, cards, list rows on hover): a soft radial highlight that follows the pointer (set `--mx`/`--my` on pointermove, rAF-throttled; radial-gradient at that point, about 18 percent white). Press: scale .96 with a spring, glass brightens slightly. Under reduced motion the highlight sits static at the top and nothing scales.
- Remove T10b's machined-metal gradients, the metallic lime button and all graphite-lime tokens; replace them with this glass and the blue accent. Graph and mini-graph nodes become small glass beads (translucent fill, a specular dot at the upper left, accent ring for the open note and suggestions).
- Typography: `-apple-system, "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif` (Display cuts for titles). Large title 32px weight 700, letter-spacing -0.02em. Sidebar section labels 11px semibold in the secondary label colour, sentence case. Label colours: light #1D1D1F / secondary #6E6E73; dark #F5F5F7 / secondary #A1A1A6. Text at least 4.5:1 everywhere, including on glass over the brightest part of the wallpaper (add a tint layer under the text if needed).

## Apple-style motion (reuse `motion.ts` springs)
- **Morph:** the command palette grows out of the search capsule (FLIP from the capsule's rect to the panel's rect, about 320ms spring) and shrinks back into it on close. Put the rect-to-transform math in a pure `flipTransform(from, to)` in `motion.ts` with a test.
- **Segmented controls** (Around this note / Most used) get a sliding glass lens thumb.
- Keep T10's note-switch, card stagger, FLIP re-rank, mini-graph pulse and learned-link drawing.
- No continuous animation anywhere (idle CPU must stay near zero).

## Accessibility
- `@media (prefers-reduced-transparency: reduce)`: every glass surface becomes solid (light #F2F2F7, dark #2C2C2E), no blur.
- Reduced motion: unchanged rule (`document.getAnimations().length` is 0 after a note switch).
- Visible focus ring (2px accent, 2px offset) on every focusable element.

## Done means
`tools/suit.cmd apptest` and `tools/suit.cmd app` pass. Report at most 10 lines. Claude will judge screenshots in dark and light, the palette morph frames, the reduced-transparency and reduced-motion states, and idle CPU.
