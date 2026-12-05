# Task T10c for Gemini Neon: living neural-fibre background

T10b (graphite-lime glass and metal) passed and is committed. The operator now wants "neuro fibre like movement in the background, something dynamic which moves continuously with a hint of white, so this doesn't look like AI slop". This overrides T10's "no looping animations" rule for this one background only. What keeps it from looking like a stock "network plexus" template: organic curved fibres (never straight lines between dots), slow and sparse, sitting behind the frosted glass, and signals that mean something.

Read `AGENTS.md` first. Files you may edit: `app/index.html`, `app/src/**`, `app/tests/**`. No backend changes, no new dependencies, no network assets. Every shell command in the foreground. Read and write only files inside this repo: anything outside it is auto-denied in headless mode and ends your run with no output.

## What it looks like
- A full-window `<canvas id="bg-fibres" aria-hidden="true">` above the ambient glows and below the panes (the glass blurs it, which is the point; where the gutters show it directly it must still be quiet).
- **Fibres:** about 22 to 30 long, thin, branching filaments like axons and dendrites. Each is a smooth curve (draw with quadratic or Catmull-Rom segments) whose points follow a slowly evolving 2D flow field, so the fibres sway and drift organically; a few fork once into a thinner branch. Line width 0.6 to 1.4 px. Colour: white at 5 to 9 percent opacity in dark, graphite #1F2328 at 6 to 10 percent in light, with a faint lime tint on at most a quarter of them.
- **Signals:** small bright points with a short fading tail travel along fibres (white at about 45 percent in dark, graphite in light), a few at a time, at varied speeds, so the background quietly "fires". Pulses that reach a fork may continue down the branch.
- **Meaning:** export `fireBurst(strength: number)` from the module. Call it when a use is recorded (`mark_used`) with strength 1, and when a learned link forms or strengthens with strength 2: a short burst of 6 to 12 brighter signals (lime-tinted for strength 2) starts near the centre of the window and spreads outward along the fibres.
- **Pace:** slow. A fibre point moves at most about 6 px per second; a full sway cycle takes 20 seconds or more. Nothing flashes or strobes.

## Cost and comfort
- One `requestAnimationFrame` loop, drawing at most 30 frames per second. Canvas backing size = window size times `min(devicePixelRatio, 1.5)`; redraw on resize (ResizeObserver).
- Pause the loop when `document.hidden`, and drop to about 10 frames per second while the window is not focused.
- Under `prefers-reduced-motion: reduce`, draw one static frame of fibres with no signals, and run no loop (react to the media query changing live).
- A palette action "Background motion: on / off" (aria-pressed state in its label), saved in `localStorage` under `amem.bgMotion`; off = one static frame and no loop.
- Set `data-running="true"` on the canvas while the loop runs and `"false"` when it does not, so Claude can check it.
- Target: under 3 percent of one CPU core in a 1280×820 window. Keep allocations out of the frame loop (reuse arrays).

## Code shape and tests
- `app/src/fibres.ts`: pure parts separated from drawing: a seeded value-noise or simplex-like `flow(x, y, t)` (deterministic for a seed), `makeFibres(seed, width, height, count)` returning point chains with branches, and `advanceSignal(signal, dt, fibreLength)`. Drawing and the loop live in a small `startFibres(canvas)` controller returning `{ stop, setEnabled, fireBurst }`.
- Tests `app/tests/fibres.test.mjs`: same seed gives the same fibres; every point is finite and inside the canvas plus a 10 percent margin; `flow` is continuous (values at nearby points differ by a small amount); a signal advances monotonically and wraps or retires at the fibre end; fibre count respects the requested count.

## Done means
`tools/suit.cmd apptest` and `tools/suit.cmd app` pass. Report at most 10 lines. Claude will check in the real app: dark and light screenshots, two frames a second apart that differ in the background, `data-running` false under reduced motion and when switched off, the burst after a recorded use, and CPU use.
