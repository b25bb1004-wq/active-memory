import test from "node:test";
import assert from "node:assert/strict";
import {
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
