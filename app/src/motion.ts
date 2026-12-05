// Pure spring easing generator and reduced-motion gate.
// Zero DOM access in springEasing; safe to run directly in Node unit tests.

export interface SpringParams {
  stiffness: number;
  damping: number;
  mass?: number;
}

export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

export const UI_SPRINGS = {
  snappy: { stiffness: 380, damping: 32, mass: 1 },
  smooth: { stiffness: 300, damping: 29, mass: 1 },
  gentle: { stiffness: 260, damping: 28, mass: 1 },
} as const satisfies Record<string, SpringParams>;

const SAMPLE_STEPS = 36;
const SETTLE_EPSILON = 0.001;
const MAX_SIM_SECONDS = 5.0;

function evaluateSpring(
  t: number,
  stiffness: number,
  damping: number,
  mass: number,
): { pos: number; vel: number } {
  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));

  if (zeta < 1 - 1e-6) {
    const sqrtTerm = Math.sqrt(1 - zeta * zeta);
    const omegaD = omega0 * sqrtTerm;
    const decay = Math.exp(-zeta * omega0 * t);
    const cos = Math.cos(omegaD * t);
    const sin = Math.sin(omegaD * t);
    const u = decay * (cos + (zeta / sqrtTerm) * sin);
    const uDot = -decay * (omega0 / sqrtTerm) * sin;
    return { pos: 1 - u, vel: -uDot };
  }

  if (zeta > 1 + 1e-6) {
    const sqrtTerm = Math.sqrt(zeta * zeta - 1);
    const r1 = -omega0 * (zeta - sqrtTerm);
    const r2 = -omega0 * (zeta + sqrtTerm);
    const denom = r2 - r1;
    const e1 = Math.exp(r1 * t);
    const e2 = Math.exp(r2 * t);
    const u = (r2 * e1 - r1 * e2) / denom;
    const uDot = (r1 * r2 * (e1 - e2)) / denom;
    return { pos: 1 - u, vel: -uDot };
  }

  // Critically damped (zeta ~= 1)
  const decay = Math.exp(-omega0 * t);
  const u = decay * (1 + omega0 * t);
  const uDot = -decay * omega0 * omega0 * t;
  return { pos: 1 - u, vel: -uDot };
}

function findSettlingTime(stiffness: number, damping: number, mass: number): number {
  const step = 0.005;
  let stableStreak = 0;
  for (let t = step; t <= MAX_SIM_SECONDS; t += step) {
    const { pos, vel } = evaluateSpring(t, stiffness, damping, mass);
    if (Math.abs(1 - pos) < SETTLE_EPSILON && Math.abs(vel) < 0.01) {
      stableStreak += 1;
      if (stableStreak >= 6) {
        return t;
      }
    } else {
      stableStreak = 0;
    }
  }
  return MAX_SIM_SECONDS;
}

function formatStop(value: number): string {
  const rounded = Number(value.toFixed(4));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Generates a CSS `linear(...)` easing string from damped spring physics.
 * Always begins at 0 and ends at 1.
 */
export function springEasing(stiffness: number, damping: number, mass = 1): string {
  if (!Number.isFinite(stiffness) || stiffness <= 0) {
    throw new RangeError("stiffness must be a positive finite number");
  }
  if (!Number.isFinite(damping) || damping <= 0) {
    throw new RangeError("damping must be a positive finite number");
  }
  if (!Number.isFinite(mass) || mass <= 0) {
    throw new RangeError("mass must be a positive finite number");
  }

  const duration = findSettlingTime(stiffness, damping, mass);
  const stops: string[] = [];

  for (let i = 0; i <= SAMPLE_STEPS; i += 1) {
    if (i === 0) {
      stops.push("0");
    } else if (i === SAMPLE_STEPS) {
      stops.push("1");
    } else {
      const t = (i / SAMPLE_STEPS) * duration;
      const { pos } = evaluateSpring(t, stiffness, damping, mass);
      stops.push(formatStop(pos));
    }
  }

  return `linear(${stops.join(", ")})`;
}

export const SPRING_SNAPPY = springEasing(
  UI_SPRINGS.snappy.stiffness,
  UI_SPRINGS.snappy.damping,
  UI_SPRINGS.snappy.mass,
);

export const SPRING_SMOOTH = springEasing(
  UI_SPRINGS.smooth.stiffness,
  UI_SPRINGS.smooth.damping,
  UI_SPRINGS.smooth.mass,
);

export const SPRING_GENTLE = springEasing(
  UI_SPRINGS.gentle.stiffness,
  UI_SPRINGS.gentle.damping,
  UI_SPRINGS.gentle.mass,
);

/**
 * Returns false when the user prefers reduced motion or when running outside a browser.
 * Queried live so dynamic OS or DevTools emulation toggles take effect immediately.
 */
export function motionOK(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Runs a Web Animation only when motion is allowed; returns null under reduced motion.
 */
export function safeAnimate(
  el: Element,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  options: KeyframeAnimationOptions,
): Animation | null {
  if (!motionOK() || typeof el.animate !== "function") {
    return null;
  }
  return el.animate(keyframes, options);
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlipTransform {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  transform: string;
}

/**
 * Computes the FLIP CSS transform that maps an element laid out at `to` visually onto `from`
 * around a centered transform-origin (`50% 50%`).
 */
export function flipTransform(from: RectLike, to: RectLike): FlipTransform {
  const toW = Number.isFinite(to.width) && to.width > 0 ? to.width : 1;
  const toH = Number.isFinite(to.height) && to.height > 0 ? to.height : 1;
  const fromW = Number.isFinite(from.width) && from.width > 0 ? from.width : toW;
  const fromH = Number.isFinite(from.height) && from.height > 0 ? from.height : toH;

  const fromLeft = Number.isFinite(from.left) ? from.left : 0;
  const fromTop = Number.isFinite(from.top) ? from.top : 0;
  const toLeft = Number.isFinite(to.left) ? to.left : 0;
  const toTop = Number.isFinite(to.top) ? to.top : 0;

  const dx = fromLeft + fromW / 2 - (toLeft + toW / 2);
  const dy = fromTop + fromH / 2 - (toTop + toH / 2);
  const sx = fromW / toW;
  const sy = fromH / toH;

  const fmt = (n: number, digits: number): string => {
    const fixed = Number(n.toFixed(digits));
    return (Object.is(fixed, -0) ? 0 : fixed).toFixed(digits);
  };

  return {
    dx,
    dy,
    sx,
    sy,
    transform: `translate(${fmt(dx, 2)}px, ${fmt(dy, 2)}px) scale(${fmt(sx, 4)}, ${fmt(sy, 4)})`,
  };
}
