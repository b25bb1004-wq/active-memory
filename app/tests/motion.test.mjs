import test from "node:test";
import assert from "node:assert/strict";
import {
  flipTransform,
  motionOK,
  SPRING_GENTLE,
  SPRING_SMOOTH,
  SPRING_SNAPPY,
  springEasing,
  UI_SPRINGS,
} from "../src/motion.ts";

function parseLinearStops(easing) {
  assert.ok(
    easing.startsWith("linear(") && easing.endsWith(")"),
    `Expected CSS linear(...) string, got: ${easing}`,
  );
  const inner = easing.slice("linear(".length, -1);
  const values = inner.split(",").map((part) => Number(part.trim()));
  assert.ok(values.length >= 16, `Expected at least 16 sample stops, got ${values.length}`);
  for (const v of values) {
    assert.ok(Number.isFinite(v), `Non-finite stop value in ${easing}`);
  }
  return values;
}

test("springEasing starts at 0, ends at 1, and UI presets overshoot by at most 2%", () => {
  const presets = [
    ["snappy", UI_SPRINGS.snappy, SPRING_SNAPPY],
    ["smooth", UI_SPRINGS.smooth, SPRING_SMOOTH],
    ["gentle", UI_SPRINGS.gentle, SPRING_GENTLE],
  ];

  for (const [name, params, precomputed] of presets) {
    const computed = springEasing(params.stiffness, params.damping, params.mass);
    assert.equal(computed, precomputed, `preset ${name} matches springEasing output`);

    const stops = parseLinearStops(computed);
    assert.equal(stops[0], 0, `${name} must start at 0`);
    assert.equal(stops[stops.length - 1], 1, `${name} must end at 1`);

    const minVal = Math.min(...stops);
    const maxVal = Math.max(...stops);
    assert.ok(minVal >= 0, `${name} dipped below 0 (${minVal})`);
    assert.ok(
      maxVal <= 1.02,
      `${name} overshot by more than 2%: max=${maxVal} (${((maxVal - 1) * 100).toFixed(2)}%)`,
    );
    // Curve should actually advance smoothly through the midrange, not jump straight from 0 to 1.
    assert.ok(
      stops.some((v) => v > 0.2 && v < 0.8),
      `${name} has intermediate progression stops`,
    );
  }
});

test("springEasing reproduces underdamped overshoot and overdamped monotonic decay", () => {
  // Strongly underdamped spring should genuinely overshoot past 1.15.
  const bouncy = parseLinearStops(springEasing(300, 10, 1));
  assert.equal(bouncy[0], 0);
  assert.equal(bouncy[bouncy.length - 1], 1);
  assert.ok(Math.max(...bouncy) > 1.15, `expected clear underdamped overshoot, got ${Math.max(...bouncy)}`);

  // Critically damped (damping = 2 * sqrt(k * m) = 2 * sqrt(256) = 32) and overdamped never overshoot.
  for (const damping of [32, 48]) {
    const stops = parseLinearStops(springEasing(256, damping, 1));
    assert.equal(stops[0], 0);
    assert.equal(stops[stops.length - 1], 1);
    assert.ok(Math.max(...stops) <= 1.0001, `damping ${damping} must not overshoot`);
    for (let i = 1; i < stops.length; i += 1) {
      assert.ok(
        stops[i] + 1e-4 >= stops[i - 1],
        `damping ${damping} should be monotonic at index ${i}: ${stops[i - 1]} -> ${stops[i]}`,
      );
    }
  }
});

test("springEasing rejects non-positive or non-finite parameters", () => {
  assert.throws(() => springEasing(0, 20), RangeError);
  assert.throws(() => springEasing(200, -5), RangeError);
  assert.throws(() => springEasing(200, 20, 0), RangeError);
  assert.throws(() => springEasing(Number.NaN, 20, 1), RangeError);
});

test("motionOK reflects prefers-reduced-motion media query", () => {
  const prevWindow = globalThis.window;
  try {
    // No window (Node) -> false.
    delete globalThis.window;
    assert.equal(motionOK(), false);

    // Reduced motion active -> false.
    globalThis.window = {
      matchMedia: (query) => ({
        matches: query.includes("prefers-reduced-motion: reduce"),
      }),
    };
    assert.equal(motionOK(), false);

    // Reduced motion off -> true.
    globalThis.window = {
      matchMedia: () => ({ matches: false }),
    };
    assert.equal(motionOK(), true);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test("flipTransform maps panel rect back onto search capsule rect around center", () => {
  const from = { left: 420, top: 10, width: 440, height: 38 };
  const to = { left: 320, top: 88, width: 640, height: 420 };
  const result = flipTransform(from, to);

  // Applying translate(dx, dy) scale(sx, sy) with center transform-origin must recover `from`.
  const toCx = to.left + to.width / 2;
  const toCy = to.top + to.height / 2;
  const mappedLeft = toCx + result.dx - (to.width * result.sx) / 2;
  const mappedTop = toCy + result.dy - (to.height * result.sy) / 2;
  const mappedWidth = to.width * result.sx;
  const mappedHeight = to.height * result.sy;

  assert.ok(Math.abs(mappedLeft - from.left) < 1e-6);
  assert.ok(Math.abs(mappedTop - from.top) < 1e-6);
  assert.ok(Math.abs(mappedWidth - from.width) < 1e-6);
  assert.ok(Math.abs(mappedHeight - from.height) < 1e-6);
  assert.equal(result.dx, 0);
  assert.equal(result.dy, -269);
  assert.ok(Math.abs(result.sx - 440 / 640) < 1e-9);
  assert.ok(Math.abs(result.sy - 38 / 420) < 1e-9);
  assert.equal(result.transform, "translate(0.00px, -269.00px) scale(0.6875, 0.0905)");
});

test("flipTransform produces identity for identical rects and guards degenerate inputs", () => {
  const rect = { left: 100, top: 50, width: 300, height: 200 };
  const id = flipTransform(rect, rect);
  assert.equal(id.dx, 0);
  assert.equal(id.dy, 0);
  assert.equal(id.sx, 1);
  assert.equal(id.sy, 1);
  assert.equal(id.transform, "translate(0.00px, 0.00px) scale(1.0000, 1.0000)");

  const offset = flipTransform(
    { left: 20, top: 12, width: 120, height: 36 },
    { left: 200, top: 140, width: 480, height: 360 },
  );
  assert.equal(offset.dx, 80 - 440);
  assert.equal(offset.dy, 30 - 320);
  assert.equal(offset.sx, 0.25);
  assert.equal(offset.sy, 0.1);

  const degenerate = flipTransform(
    { left: 0, top: 0, width: 0, height: -5 },
    { left: 0, top: 0, width: 0, height: 0 },
  );
  assert.ok(Number.isFinite(degenerate.dx));
  assert.ok(Number.isFinite(degenerate.dy));
  assert.ok(Number.isFinite(degenerate.sx));
  assert.ok(Number.isFinite(degenerate.sy));
});
