// Pure, deterministic per-component Fruchterman-Reingold layout and screen-space Fit math.
// Zero DOM access; safe to run directly in Node unit tests and browser/webview.

export interface GraphNodeInput {
  id: number;
  title: string;
  uses: number;
}

export interface GraphEdgeInput {
  a: number;
  b: number;
  kind: "linked" | "learned";
  weight: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface LayoutOptions {
  width?: number;
  height?: number;
  iterations?: number;
  seed?: number;
  initialPositions?: ReadonlyMap<number, Point>;
  focusId?: number | null;
}

export interface PositionedNode extends GraphNodeInput {
  x: number;
  y: number;
  radius: number;
  degree: number;
}

export interface GraphBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface GraphLayout {
  nodes: PositionedNode[];
  positions: Map<number, Point>;
  bounds: GraphBounds;
}

export interface FitTransform {
  tx: number;
  ty: number;
  scale: number;
}

export interface FitOptions {
  visibleLabelIds?: ReadonlySet<number>;
  labelHalfWidths?: ReadonlyMap<number, number>;
  minScale?: number;
  maxScale?: number;
  fillRatio?: number;
  minEdgePadding?: number;
  minBottomPadding?: number;
}

export const MIN_NODE_RADIUS = 5;
export const MAX_NODE_RADIUS = 14;
export const LABEL_ALL_THRESHOLD = 30;
export const DEFAULT_LABEL_MAX_CHARS = 28;

const DEFAULT_WIDTH = 800;
const DEFAULT_HEIGHT = 600;
const DEFAULT_ITERATIONS = 300;
const DEFAULT_SEED = 0x51a7c3d9;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const COMPONENT_IDEAL_EDGE = 105;
const COMPONENT_GAP = 76;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mixSeed(baseSeed: number, salt: number): number {
  return (Math.imul(baseSeed ^ (salt >>> 0), 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
}

export function nodeRadius(uses: number): number {
  const safeUses = Number.isFinite(uses) && uses > 0 ? uses : 0;
  const span = MAX_NODE_RADIUS - MIN_NODE_RADIUS;
  return MIN_NODE_RADIUS + Math.min(span, Math.sqrt(safeUses) * 1.8);
}

export function truncateGraphLabel(title: string, maxLen = DEFAULT_LABEL_MAX_CHARS): string {
  return title.length > maxLen ? `${title.slice(0, maxLen - 1)}\u2026` : title;
}

export function estimateLabelHalfWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if ("ilI1.,:;|!'\"".includes(ch)) {
      width += 3.6;
    } else if ("mwMW@%".includes(ch)) {
      width += 9.8;
    } else if (ch === " ") {
      width += 3.8;
    } else if (ch >= "A" && ch <= "Z") {
      width += 8.0;
    } else {
      width += 6.7;
    }
  }
  return width / 2 + 5;
}

export function selectVisibleLabelIds(
  nodes: ReadonlyArray<GraphNodeInput>,
  focusId: number | null,
  topN = 20,
  labelAllThreshold = LABEL_ALL_THRESHOLD,
): Set<number> {
  const visible = new Set<number>();
  if (nodes.length <= labelAllThreshold) {
    for (const node of nodes) {
      visible.add(node.id);
    }
    return visible;
  }
  if (focusId !== null && nodes.some((n) => n.id === focusId)) {
    visible.add(focusId);
  }
  const ranked = [...nodes].sort((a, b) => b.uses - a.uses || a.id - b.id);
  for (const node of ranked.slice(0, Math.max(0, topN))) {
    visible.add(node.id);
  }
  return visible;
}

interface MergedPairEdge {
  u: number;
  v: number;
  weight: number;
}

interface ComponentLayout {
  indices: number[];
  minId: number;
  hasFocus: boolean;
  lx: Float64Array;
  ly: Float64Array;
  width: number;
  height: number;
}

function deterministicUnitVector(i: number, j: number): [number, number] {
  const angle = (((i * 73 + j * 37 + 19) % 360) * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle)];
}

function layoutConnectedComponent(
  indices: number[],
  sortedNodes: ReadonlyArray<GraphNodeInput>,
  radii: Float64Array,
  edges: ReadonlyArray<MergedPairEdge>,
  iterations: number,
  seed: number,
  focusId: number | null,
  initialPositions?: ReadonlyMap<number, Point>,
): ComponentLayout {
  const m = indices.length;
  const minId = sortedNodes[indices[0]].id;
  const hasFocus = focusId !== null && indices.some((idx) => sortedNodes[idx].id === focusId);
  const lx = new Float64Array(m);
  const ly = new Float64Array(m);

  if (m === 1) {
    const r = radii[indices[0]];
    lx[0] = r;
    ly[0] = r;
    return { indices, minId, hasFocus, lx, ly, width: r * 2, height: r * 2 };
  }

  // Re-center any warm-start coordinates around local origin so intra-component orientation stays stable.
  const hasWarm = new Uint8Array(m);
  let warmCount = 0;
  let warmSumX = 0;
  let warmSumY = 0;
  for (let i = 0; i < m; i += 1) {
    const prev = initialPositions?.get(sortedNodes[indices[i]].id);
    if (prev && Number.isFinite(prev.x) && Number.isFinite(prev.y)) {
      hasWarm[i] = 1;
      lx[i] = prev.x;
      ly[i] = prev.y;
      warmSumX += prev.x;
      warmSumY += prev.y;
      warmCount += 1;
    }
  }
  const warmCx = warmCount > 0 ? warmSumX / warmCount : 0;
  const warmCy = warmCount > 0 ? warmSumY / warmCount : 0;

  const k = COMPONENT_IDEAL_EDGE;
  const kSq = k * k;
  const spreadRadius = k * Math.sqrt(m) * 0.65;
  const rand = createRng(mixSeed(seed, minId));

  for (let i = 0; i < m; i += 1) {
    if (hasWarm[i]) {
      lx[i] -= warmCx;
      ly[i] -= warmCy;
    } else if (sortedNodes[indices[i]].id === focusId) {
      lx[i] = (rand() - 0.5) * 4;
      ly[i] = (rand() - 0.5) * 4;
    } else {
      const r = spreadRadius * Math.sqrt((i + 0.5) / m);
      const theta = i * GOLDEN_ANGLE + (rand() - 0.5) * 0.15;
      lx[i] = Math.cos(theta) * r;
      ly[i] = Math.sin(theta) * r;
    }
  }

  const warmRatio = warmCount / m;
  const initialTemp = Math.max(k * 0.8, spreadRadius * (warmRatio > 0.6 ? 0.14 : 0.28));
  const gravity = 0.06;
  const dx = new Float64Array(m);
  const dy = new Float64Array(m);

  for (let iter = 0; iter < iterations; iter += 1) {
    const progress = iter / iterations;
    const temp = initialTemp * Math.pow(1 - progress, 1.25);
    dx.fill(0);
    dy.fill(0);

    // Pairwise repulsion + short-range collision cushion within this component.
    for (let i = 0; i < m; i += 1) {
      for (let j = i + 1; j < m; j += 1) {
        let vx = lx[i] - lx[j];
        let vy = ly[i] - ly[j];
        const distSq = vx * vx + vy * vy;
        let dist: number;

        if (distSq < 1e-6) {
          const [ux, uy] = deterministicUnitVector(indices[i], indices[j]);
          vx = ux * 0.1;
          vy = uy * 0.1;
          dist = 0.1;
        } else {
          dist = Math.sqrt(distSq);
        }

        const minSep = radii[indices[i]] + radii[indices[j]] + 20;
        let force = kSq / dist;
        if (dist < minSep) {
          force += (minSep - dist) * 3.0;
        }

        const fx = (vx / dist) * force;
        const fy = (vy / dist) * force;
        dx[i] += fx;
        dy[i] += fy;
        dx[j] -= fx;
        dy[j] -= fy;
      }
    }

    // Spring attraction along merged edges.
    for (const edge of edges) {
      const { u, v, weight } = edge;
      const vx = lx[u] - lx[v];
      const vy = ly[u] - ly[v];
      const dist = Math.sqrt(vx * vx + vy * vy);
      if (dist > 1e-6) {
        const wf = 0.65 + 0.35 * Math.min(2, weight);
        const force = ((dist * dist) / k) * wf;
        const fx = (vx / dist) * force;
        const fy = (vy / dist) * force;
        dx[u] -= fx;
        dy[u] -= fy;
        dx[v] += fx;
        dy[v] += fy;
      }
    }

    // Gentle local gravity keeps long chains and branches tidy without crushing structure.
    for (let i = 0; i < m; i += 1) {
      dx[i] -= lx[i] * gravity;
      dy[i] -= ly[i] * gravity;
    }

    // Apply cooled displacement.
    for (let i = 0; i < m; i += 1) {
      const disp = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]);
      if (disp > 1e-9) {
        const step = Math.min(disp, temp);
        lx[i] += (dx[i] / disp) * step;
        ly[i] += (dy[i] / disp) * step;
      }
    }
  }

  // Deterministic post-pass guarantees circles never overlap or share coordinates.
  for (let pass = 0; pass < 8; pass += 1) {
    let moved = false;
    for (let i = 0; i < m; i += 1) {
      for (let j = i + 1; j < m; j += 1) {
        const vx = lx[i] - lx[j];
        const vy = ly[i] - ly[j];
        const dist = Math.sqrt(vx * vx + vy * vy);
        const minSep = radii[indices[i]] + radii[indices[j]] + 10;
        if (dist < minSep) {
          let ux: number;
          let uy: number;
          if (dist < 1e-6) {
            [ux, uy] = deterministicUnitVector(indices[i], indices[j]);
          } else {
            ux = vx / dist;
            uy = vy / dist;
          }
          const push = (minSep - dist) * 0.55;
          lx[i] += ux * push;
          ly[i] += uy * push;
          lx[j] -= ux * push;
          ly[j] -= uy * push;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  // Normalise component box to start at (0, 0) for packing.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < m; i += 1) {
    const r = radii[indices[i]];
    minX = Math.min(minX, lx[i] - r);
    minY = Math.min(minY, ly[i] - r);
    maxX = Math.max(maxX, lx[i] + r);
    maxY = Math.max(maxY, ly[i] + r);
  }
  for (let i = 0; i < m; i += 1) {
    lx[i] -= minX;
    ly[i] -= minY;
  }

  return {
    indices,
    minId,
    hasFocus,
    lx,
    ly,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

interface PackedRow {
  items: number[];
  width: number;
  height: number;
}

function packRowsForLimit(
  components: ReadonlyArray<ComponentLayout>,
  rowLimit: number,
  gap: number,
): { rows: PackedRow[]; packedW: number; packedH: number } {
  const rows: PackedRow[] = [];
  let items: number[] = [];
  let rowW = 0;
  let rowH = 0;

  for (let i = 0; i < components.length; i += 1) {
    const c = components[i];
    const nextW = items.length === 0 ? c.width : rowW + gap + c.width;
    if (items.length > 0 && nextW > rowLimit + 1e-6) {
      rows.push({ items, width: rowW, height: rowH });
      items = [i];
      rowW = c.width;
      rowH = c.height;
    } else {
      items.push(i);
      rowW = nextW;
      rowH = Math.max(rowH, c.height);
    }
  }
  if (items.length > 0) {
    rows.push({ items, width: rowW, height: rowH });
  }

  let packedW = 0;
  let packedH = 0;
  for (let i = 0; i < rows.length; i += 1) {
    packedW = Math.max(packedW, rows[i].width);
    packedH += rows[i].height;
    if (i > 0) packedH += gap;
  }
  return { rows, packedW: Math.max(1, packedW), packedH: Math.max(1, packedH) };
}

function packComponents(
  components: ReadonlyArray<ComponentLayout>,
  stageW: number,
  stageH: number,
  gap: number,
): { offsets: Point[]; packedW: number; packedH: number } {
  const count = components.length;
  if (count === 1) {
    return {
      offsets: [{ x: 0, y: 0 }],
      packedW: components[0].width,
      packedH: components[0].height,
    };
  }

  // Test a deterministic set of candidate row widths and pick the one that best fits the stage aspect ratio.
  const candidates = new Set<number>();
  let maxCompW = 0;
  let prefixW = 0;
  for (let i = 0; i < count; i += 1) {
    maxCompW = Math.max(maxCompW, components[i].width);
    prefixW = i === 0 ? components[i].width : prefixW + gap + components[i].width;
    if (i < 16 || i === count - 1) {
      candidates.add(prefixW);
    }
  }
  candidates.add(maxCompW);
  const totalW = prefixW;
  for (let step = 1; step <= 16; step += 1) {
    candidates.add(maxCompW + ((totalW - maxCompW) * step) / 16);
  }

  const targetAspect = stageW / Math.max(1, stageH);
  let best = packRowsForLimit(components, totalW, gap);
  let bestFit = Math.min(stageW / best.packedW, stageH / best.packedH);
  let bestArea = best.packedW * best.packedH;
  let bestAspectDiff = Math.abs(best.packedW / best.packedH - targetAspect);

  for (const limit of candidates) {
    const trial = packRowsForLimit(components, limit, gap);
    const fit = Math.min(stageW / trial.packedW, stageH / trial.packedH);
    const area = trial.packedW * trial.packedH;
    const aspectDiff = Math.abs(trial.packedW / trial.packedH - targetAspect);
    const betterFit = fit > bestFit + 1e-6;
    const tiedFit = Math.abs(fit - bestFit) <= 1e-6;
    if (
      betterFit ||
      (tiedFit && (area < bestArea - 1e-3 || (Math.abs(area - bestArea) <= 1e-3 && aspectDiff < bestAspectDiff)))
    ) {
      best = trial;
      bestFit = fit;
      bestArea = area;
      bestAspectDiff = aspectDiff;
    }
  }

  const offsets: Point[] = Array.from({ length: count }, () => ({ x: 0, y: 0 }));
  let cursorY = 0;
  for (const row of best.rows) {
    let cursorX = (best.packedW - row.width) / 2;
    for (const compIdx of row.items) {
      const comp = components[compIdx];
      offsets[compIdx] = {
        x: cursorX,
        y: cursorY + (row.height - comp.height) / 2,
      };
      cursorX += comp.width + gap;
    }
    cursorY += row.height + gap;
  }

  return { offsets, packedW: best.packedW, packedH: best.packedH };
}

export function layoutGraph(
  inputNodes: ReadonlyArray<GraphNodeInput>,
  inputEdges: ReadonlyArray<GraphEdgeInput>,
  options: LayoutOptions = {},
): GraphLayout {
  const width =
    Number.isFinite(options.width) && (options.width ?? 0) > 0
      ? (options.width as number)
      : DEFAULT_WIDTH;
  const height =
    Number.isFinite(options.height) && (options.height ?? 0) > 0
      ? (options.height as number)
      : DEFAULT_HEIGHT;
  const iterations = Math.max(
    1,
    Math.floor(
      Number.isFinite(options.iterations) ? (options.iterations as number) : DEFAULT_ITERATIONS,
    ),
  );
  const seed = options.seed ?? DEFAULT_SEED;
  const initialPositions = options.initialPositions;
  const focusId = options.focusId ?? null;

  const sortedNodes = [...inputNodes].sort((a, b) => a.id - b.id);
  const n = sortedNodes.length;
  const cx = width / 2;
  const cy = height / 2;

  if (n === 0) {
    return {
      nodes: [],
      positions: new Map(),
      bounds: { minX: 0, minY: 0, maxX: width, maxY: height },
    };
  }

  const indexById = new Map<number, number>();
  const radii = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    indexById.set(sortedNodes[i].id, i);
    radii[i] = nodeRadius(sortedNodes[i].uses);
  }

  // Merge linked + learned edges per unordered node pair for spring attraction and compute degree.
  const pairWeights = new Map<string, MergedPairEdge>();
  const neighborSets: Array<Set<number>> = Array.from({ length: n }, () => new Set<number>());
  for (const e of inputEdges) {
    const ui = indexById.get(e.a);
    const vi = indexById.get(e.b);
    if (ui === undefined || vi === undefined || ui === vi) continue;
    neighborSets[ui].add(vi);
    neighborSets[vi].add(ui);
    const u = Math.min(ui, vi);
    const v = Math.max(ui, vi);
    const key = `${u}:${v}`;
    const w = Number.isFinite(e.weight) && e.weight > 0 ? e.weight : 0.2;
    const existing = pairWeights.get(key);
    if (existing) {
      existing.weight += w;
    } else {
      pairWeights.set(key, { u, v, weight: w });
    }
  }
  const mergedEdges = Array.from(pairWeights.values()).sort(
    (a, b) => a.u - b.u || a.v - b.v,
  );

  // Decompose into connected components so unconnected groups never repel into opposite corners.
  const visited = new Uint8Array(n);
  const componentIndexLists: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    if (visited[i]) continue;
    const comp: number[] = [];
    const queue: number[] = [i];
    visited[i] = 1;
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      comp.push(curr);
      for (const next of neighborSets[curr]) {
        if (!visited[next]) {
          visited[next] = 1;
          queue.push(next);
        }
      }
    }
    comp.sort((a, b) => a - b);
    componentIndexLists.push(comp);
  }

  // Build per-component local edge lists and run deterministic FR layout per component.
  const compIdByNode = new Int32Array(n);
  const localIdxByNode = new Int32Array(n);
  const compEdges: MergedPairEdge[][] = componentIndexLists.map(() => []);
  for (let c = 0; c < componentIndexLists.length; c += 1) {
    const list = componentIndexLists[c];
    for (let li = 0; li < list.length; li += 1) {
      compIdByNode[list[li]] = c;
      localIdxByNode[list[li]] = li;
    }
  }
  for (const edge of mergedEdges) {
    const c = compIdByNode[edge.u];
    compEdges[c].push({
      u: localIdxByNode[edge.u],
      v: localIdxByNode[edge.v],
      weight: edge.weight,
    });
  }

  const laidOutComponents: ComponentLayout[] = componentIndexLists.map((indices, c) =>
    layoutConnectedComponent(
      indices,
      sortedNodes,
      radii,
      compEdges[c],
      iterations,
      seed,
      focusId,
      initialPositions,
    ),
  );

  // Order components deterministically: focus component first, then largest first, then lowest node id.
  laidOutComponents.sort(
    (a, b) =>
      Number(b.hasFocus) - Number(a.hasFocus) ||
      b.indices.length - a.indices.length ||
      a.minId - b.minId,
  );

  const { offsets, packedW, packedH } = packComponents(
    laidOutComponents,
    width,
    height,
    COMPONENT_GAP,
  );

  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const shiftX = cx - packedW / 2;
  const shiftY = cy - packedH / 2;

  for (let c = 0; c < laidOutComponents.length; c += 1) {
    const comp = laidOutComponents[c];
    const off = offsets[c];
    for (let li = 0; li < comp.indices.length; li += 1) {
      const globalIdx = comp.indices[li];
      x[globalIdx] = shiftX + off.x + comp.lx[li];
      y[globalIdx] = shiftY + off.y + comp.ly[li];
    }
  }

  const positioned: PositionedNode[] = [];
  const positions = new Map<number, Point>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i += 1) {
    const px = x[i];
    const py = y[i];
    const r = radii[i];
    const node = sortedNodes[i];
    positioned.push({
      ...node,
      x: px,
      y: py,
      radius: r,
      degree: neighborSets[i].size,
    });
    positions.set(node.id, { x: px, y: py });
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }

  return {
    nodes: positioned,
    positions,
    bounds: { minX, minY, maxX, maxY },
  };
}

interface ScreenMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function visualSpanAtScale(
  nodes: ReadonlyArray<PositionedNode>,
  margins: ReadonlyArray<ScreenMargins>,
  scale: number,
): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    const m = margins[i];
    const sx = n.x * scale;
    const sy = n.y * scale;
    minX = Math.min(minX, sx - m.left);
    maxX = Math.max(maxX, sx + m.right);
    minY = Math.min(minY, sy - m.top);
    maxY = Math.max(maxY, sy + m.bottom);
  }
  return { minX, maxX, minY, maxY };
}

export function computeFitTransform(
  nodes: ReadonlyArray<PositionedNode>,
  stageWidth: number,
  stageHeight: number,
  options: FitOptions = {},
): FitTransform {
  const safeW = Number.isFinite(stageWidth) && stageWidth > 40 ? stageWidth : DEFAULT_WIDTH;
  const safeH = Number.isFinite(stageHeight) && stageHeight > 40 ? stageHeight : DEFAULT_HEIGHT;
  if (nodes.length === 0) {
    return { tx: 0, ty: 0, scale: 1 };
  }

  const fillRatio = options.fillRatio ?? 0.85;
  const minScale = options.minScale ?? 0.15;
  const maxScale = options.maxScale ?? 3.0;
  const minEdgePad = options.minEdgePadding ?? 16;
  const minBottomPad = options.minBottomPadding ?? 36;
  const visibleLabels = options.visibleLabelIds ?? selectVisibleLabelIds(nodes, null);

  const marginX = Math.max(minEdgePad, (safeW * (1 - fillRatio)) / 2);
  const topMargin = Math.max(minEdgePad, (safeH * (1 - fillRatio)) / 2);
  const bottomMargin = Math.max(minBottomPad, (safeH * (1 - fillRatio)) / 2);
  const targetW = Math.max(40, safeW - marginX * 2);
  const targetH = Math.max(40, safeH - topMargin - bottomMargin);
  const targetCenterX = safeW / 2;
  const targetCenterY = topMargin + targetH / 2;

  const margins: ScreenMargins[] = nodes.map((node) => {
    const base = node.radius + 6;
    if (!visibleLabels.has(node.id)) {
      return { left: base, right: base, top: base, bottom: base };
    }
    const measured = options.labelHalfWidths?.get(node.id);
    const labelHalf =
      measured !== undefined && Number.isFinite(measured) && measured > 0
        ? measured
        : estimateLabelHalfWidth(truncateGraphLabel(node.title));
    const side = Math.max(base, labelHalf);
    return {
      left: side,
      right: side,
      top: base,
      bottom: node.radius + 20,
    };
  });

  if (nodes.length === 1) {
    const span = visualSpanAtScale(nodes, margins, 1);
    return {
      tx: targetCenterX - (span.minX + span.maxX) / 2,
      ty: targetCenterY - (span.minY + span.maxY) / 2,
      scale: 1,
    };
  }

  // Visual extent is monotone non-decreasing in scale; binary search finds the exact scale filling ~85% without clipping labels.
  const atMin = visualSpanAtScale(nodes, margins, minScale);
  const atMax = visualSpanAtScale(nodes, margins, maxScale);
  let scale: number;
  if (atMax.maxX - atMax.minX <= targetW && atMax.maxY - atMax.minY <= targetH) {
    scale = maxScale;
  } else if (atMin.maxX - atMin.minX >= targetW || atMin.maxY - atMin.minY >= targetH) {
    scale = minScale;
  } else {
    let lo = minScale;
    let hi = maxScale;
    for (let iter = 0; iter < 28; iter += 1) {
      const mid = (lo + hi) / 2;
      const span = visualSpanAtScale(nodes, margins, mid);
      if (span.maxX - span.minX <= targetW && span.maxY - span.minY <= targetH) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    scale = lo;
  }

  const finalSpan = visualSpanAtScale(nodes, margins, scale);
  return {
    tx: targetCenterX - (finalSpan.minX + finalSpan.maxX) / 2,
    ty: targetCenterY - (finalSpan.minY + finalSpan.maxY) / 2,
    scale,
  };
}

export type MiniEdgeKind = "learned" | "linked" | "via";

export interface MiniGraphInput {
  id: number;
  title: string;
  activation: number;
  edgeKind: MiniEdgeKind;
}

export interface MiniGraphNode {
  id: number;
  title: string;
  x: number;
  y: number;
  radius: number;
  rank: number;
  activation: number;
  edgeKind: MiniEdgeKind | null;
  distance: number;
}

export interface MiniGraphLayout {
  width: number;
  height: number;
  cx: number;
  cy: number;
  center: MiniGraphNode;
  nodes: MiniGraphNode[];
}

export const MINI_GRAPH_MAX_NODES = 12;

/**
 * Radial layout for the right-pane mini live graph: the open note at the centre
 * and up to 11 suggestions orbiting around it, closer for higher activation.
 */
export function layoutMiniGraph(
  center: { id: number; title: string },
  suggestions: ReadonlyArray<MiniGraphInput>,
  width = 296,
  height = 170,
): MiniGraphLayout {
  const safeW = Number.isFinite(width) && width > 80 ? width : 296;
  const safeH = Number.isFinite(height) && height > 80 ? height : 170;
  const cx = safeW / 2;
  const cy = safeH / 2;

  const capped = suggestions.slice(0, MINI_GRAPH_MAX_NODES - 1);
  const maxAct = capped.reduce((acc, s) => Math.max(acc, s.activation), 0);

  const minRx = Math.min(44, safeW * 0.2);
  const maxRx = Math.max(minRx + 8, safeW / 2 - 44);
  const minRy = Math.min(30, safeH * 0.22);
  const maxRy = Math.max(minRy + 6, safeH / 2 - 26);

  const k = capped.length;
  // Offset starting angle away from exact top/bottom so the first label sits cleanly in open space.
  const angleOffset = -Math.PI / 2 + 0.44;

  const nodes: MiniGraphNode[] = capped.map((item, rank) => {
    const norm = maxAct > 0 ? Math.max(0, Math.min(1, item.activation / maxAct)) : 0;
    const rankFrac = k > 1 ? rank / (k - 1) : 0;
    const distBlend = 0.8 * (1 - norm) + 0.2 * rankFrac;
    const radialBlend = 0.45 + 0.55 * distBlend;
    const rx = minRx + (maxRx - minRx) * radialBlend;
    const ry = minRy + (maxRy - minRy) * radialBlend;
    // Golden-angle step keeps consecutive top ranks spread across both halves instead of clumping.
    const angle = angleOffset + rank * 2.39996;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    const distance = Math.hypot(x - cx, y - cy);
    const radius = 4.5 + norm * 3.0;
    return {
      id: item.id,
      title: item.title,
      x,
      y,
      radius,
      rank,
      activation: item.activation,
      edgeKind: item.edgeKind,
      distance,
    };
  });

  return {
    width: safeW,
    height: safeH,
    cx,
    cy,
    center: {
      id: center.id,
      title: center.title,
      x: cx,
      y: cy,
      radius: 8,
      rank: -1,
      activation: 1,
      edgeKind: null,
      distance: 0,
    },
    nodes,
  };
}
