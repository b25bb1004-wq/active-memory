import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFitTransform,
  estimateLabelHalfWidth,
  layoutGraph,
  layoutMiniGraph,
  MAX_NODE_RADIUS,
  MIN_NODE_RADIUS,
  MINI_GRAPH_MAX_NODES,
  nodeRadius,
  selectVisibleLabelIds,
  truncateGraphLabel,
} from "../src/graph.ts";

function sampleGraph(count = 24) {
  const nodes = [];
  const edges = [];
  for (let i = 1; i <= count; i += 1) {
    nodes.push({ id: i, title: `Note ${i}`, uses: (i * 3) % 15 });
  }
  for (let i = 1; i < count; i += 1) {
    edges.push({ a: i, b: i + 1, kind: "linked", weight: 1.0 });
    if (i + 3 <= count) {
      edges.push({ a: i, b: i + 3, kind: "learned", weight: 0.45 });
    }
  }
  return { nodes, edges };
}

test("same input produces identical positions deterministically", () => {
  const { nodes, edges } = sampleGraph(30);
  const runA = layoutGraph(nodes, edges, { focusId: 1 });
  const runB = layoutGraph([...nodes].reverse(), [...edges].reverse(), { focusId: 1 });

  assert.equal(runA.nodes.length, runB.nodes.length);
  for (let i = 0; i < runA.nodes.length; i += 1) {
    assert.equal(runA.nodes[i].id, runB.nodes[i].id);
    assert.equal(runA.nodes[i].x, runB.nodes[i].x);
    assert.equal(runA.nodes[i].y, runB.nodes[i].y);
  }
});

test("no two nodes share a position and all positions are finite", () => {
  const { nodes, edges } = sampleGraph(120);
  const layout = layoutGraph(nodes, edges);

  assert.equal(layout.nodes.length, 120);
  for (const n of layout.nodes) {
    assert.ok(Number.isFinite(n.x), `non-finite x for node ${n.id}`);
    assert.ok(Number.isFinite(n.y), `non-finite y for node ${n.id}`);
    assert.ok(Number.isFinite(n.radius) && n.radius > 0);
  }
  for (let i = 0; i < layout.nodes.length; i += 1) {
    for (let j = i + 1; j < layout.nodes.length; j += 1) {
      const dx = layout.nodes[i].x - layout.nodes[j].x;
      const dy = layout.nodes[i].y - layout.nodes[j].y;
      const dist = Math.hypot(dx, dy);
      assert.ok(
        dist > 1,
        `nodes ${layout.nodes[i].id} and ${layout.nodes[j].id} share or nearly share a position (dist=${dist})`,
      );
    }
  }
});

test("separates coincident initial positions and handles edge cases cleanly", () => {
  const nodes = [
    { id: 1, title: "A", uses: 5 },
    { id: 2, title: "B", uses: 5 },
    { id: 3, title: "C", uses: 0 },
  ];
  const edges = [
    { a: 1, b: 1, kind: "linked", weight: 1 }, // self-loop ignored
    { a: 1, b: 999, kind: "learned", weight: 0.5 }, // missing target ignored
    { a: 1, b: 2, kind: "linked", weight: 1 },
    { a: 1, b: 2, kind: "learned", weight: 0.6 },
  ];
  const coincident = new Map([
    [1, { x: 100, y: 100 }],
    [2, { x: 100, y: 100 }],
    [3, { x: Number.NaN, y: Number.POSITIVE_INFINITY }],
  ]);

  const layout = layoutGraph(nodes, edges, { initialPositions: coincident });
  for (const n of layout.nodes) {
    assert.ok(Number.isFinite(n.x));
    assert.ok(Number.isFinite(n.y));
  }
  const dist12 = Math.hypot(
    layout.nodes[0].x - layout.nodes[1].x,
    layout.nodes[0].y - layout.nodes[1].y,
  );
  assert.ok(dist12 > 5, `coincident warm-start nodes should separate (dist=${dist12})`);

  const empty = layoutGraph([], []);
  assert.equal(empty.nodes.length, 0);

  const single = layoutGraph([{ id: 7, title: "Solo", uses: 2 }], []);
  assert.equal(single.nodes.length, 1);
  assert.ok(Number.isFinite(single.nodes[0].x) && Number.isFinite(single.nodes[0].y));
});

function componentCentroid(nodes) {
  let sx = 0;
  let sy = 0;
  for (const n of nodes) {
    sx += n.x;
    sy += n.y;
  }
  return { x: sx / nodes.length, y: sy / nodes.length };
}

function componentDiameter(nodes) {
  let maxDist = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      maxDist = Math.max(maxDist, Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y));
    }
  }
  return maxDist;
}

test("two disconnected triangles stay packed within 3x larger diameter and never share a position", () => {
  const nodes = [
    { id: 1, title: "Alpha", uses: 4 },
    { id: 2, title: "Beta", uses: 2 },
    { id: 3, title: "Gamma", uses: 1 },
    { id: 4, title: "Delta", uses: 5 },
    { id: 5, title: "Epsilon", uses: 3 },
    { id: 6, title: "Zeta", uses: 0 },
  ];
  const edges = [
    { a: 1, b: 2, kind: "linked", weight: 1.0 },
    { a: 2, b: 3, kind: "linked", weight: 1.0 },
    { a: 3, b: 1, kind: "learned", weight: 0.7 },
    { a: 4, b: 5, kind: "linked", weight: 1.0 },
    { a: 5, b: 6, kind: "linked", weight: 1.0 },
    { a: 6, b: 4, kind: "learned", weight: 0.7 },
  ];

  const layout = layoutGraph(nodes, edges, { width: 800, height: 600 });
  const layoutReversed = layoutGraph([...nodes].reverse(), [...edges].reverse(), {
    width: 800,
    height: 600,
  });

  // Deterministic across input orderings.
  for (let i = 0; i < layout.nodes.length; i += 1) {
    assert.equal(layout.nodes[i].x, layoutReversed.nodes[i].x);
    assert.equal(layout.nodes[i].y, layoutReversed.nodes[i].y);
  }

  // No two nodes share a position or overlap.
  for (let i = 0; i < layout.nodes.length; i += 1) {
    for (let j = i + 1; j < layout.nodes.length; j += 1) {
      const a = layout.nodes[i];
      const b = layout.nodes[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(dist > a.radius + b.radius, `nodes ${a.id} and ${b.id} overlap (dist=${dist})`);
    }
  }

  const triA = layout.nodes.filter((n) => n.id <= 3);
  const triB = layout.nodes.filter((n) => n.id >= 4);
  const cA = componentCentroid(triA);
  const cB = componentCentroid(triB);
  const centroidDist = Math.hypot(cA.x - cB.x, cA.y - cB.y);
  const largerDiameter = Math.max(componentDiameter(triA), componentDiameter(triB));

  assert.ok(largerDiameter > 0, "component diameter should be positive");
  assert.ok(
    centroidDist <= 3 * largerDiameter,
    `disconnected triangles drifted too far apart: centroidDist=${centroidDist.toFixed(1)}, 3*diameter=${(3 * largerDiameter).toFixed(1)}`,
  );
});

test("nodeRadius stays in [5, 14] and grows monotonically; labels show all <= 30 and focus + top 20 above 30", () => {
  for (const uses of [-5, 0, 1, 4, 9, 25, 100, 10000, Number.NaN]) {
    const r = nodeRadius(uses);
    assert.ok(
      r >= MIN_NODE_RADIUS && r <= MAX_NODE_RADIUS,
      `radius ${r} for uses=${uses} outside [${MIN_NODE_RADIUS}, ${MAX_NODE_RADIUS}]`,
    );
  }
  assert.equal(nodeRadius(0), 5);
  assert.ok(nodeRadius(0) < nodeRadius(1));
  assert.ok(nodeRadius(1) < nodeRadius(9));
  assert.ok(nodeRadius(9) < nodeRadius(25));
  assert.equal(nodeRadius(100), 14);

  const fourteen = Array.from({ length: 14 }, (_, idx) => ({
    id: idx + 1,
    title: `Note ${idx + 1}`,
    uses: idx,
  }));
  assert.equal(selectVisibleLabelIds(fourteen, null, 20).size, 14);

  const thirty = Array.from({ length: 30 }, (_, idx) => ({
    id: idx + 1,
    title: `Node ${idx + 1}`,
    uses: idx,
  }));
  assert.equal(selectVisibleLabelIds(thirty, 1, 20).size, 30);

  const forty = Array.from({ length: 40 }, (_, idx) => ({
    id: idx + 1,
    title: `Node ${idx + 1}`,
    uses: idx,
  }));
  // Above 30 nodes: focus (id 1, 0 uses) + top 20 by uses (ids 21..40) = 21 labels.
  const labels = selectVisibleLabelIds(forty, 1, 20);
  assert.equal(labels.size, 21);
  assert.ok(labels.has(1));
  assert.ok(labels.has(40));
  assert.ok(!labels.has(2));
});

test("computeFitTransform fills ~85% of stage without clipping labels on two unconnected groups", () => {
  // Mirrors the real-app check: 5 ML notes + 9 trip/coffee notes in two unconnected groups.
  const nodes = [
    { id: 1, title: "Transformer attention notes", uses: 9 },
    { id: 2, title: "LoRA rank experiments", uses: 6 },
    { id: 3, title: "Gradient checkpointing", uses: 3 },
    { id: 4, title: "Tokenizer edge cases", uses: 2 },
    { id: 5, title: "Eval harness checklist", uses: 4 },
    { id: 6, title: "Kyoto autumn itinerary planning", uses: 11 },
    { id: 7, title: "Pour-over grind settings", uses: 8 },
    { id: 8, title: "Espresso dial-in log", uses: 7 },
    { id: 9, title: "Roasters to visit in Tokyo", uses: 5 },
    { id: 10, title: "Packing list rain gear", uses: 2 },
    { id: 11, title: "Shinkansen seat tips", uses: 3 },
    { id: 12, title: "V60 water temperature", uses: 4 },
    { id: 13, title: "Matcha whisking notes", uses: 1 },
    { id: 14, title: "Hotel confirmations", uses: 1 },
  ];
  const edges = [
    { a: 1, b: 2, kind: "linked", weight: 1.0 },
    { a: 1, b: 3, kind: "linked", weight: 1.0 },
    { a: 2, b: 5, kind: "learned", weight: 0.6 },
    { a: 3, b: 4, kind: "linked", weight: 1.0 },
    { a: 6, b: 9, kind: "linked", weight: 1.0 },
    { a: 6, b: 10, kind: "linked", weight: 1.0 },
    { a: 6, b: 11, kind: "linked", weight: 1.0 },
    { a: 6, b: 14, kind: "linked", weight: 1.0 },
    { a: 7, b: 8, kind: "learned", weight: 0.8 },
    { a: 7, b: 12, kind: "linked", weight: 1.0 },
    { a: 8, b: 9, kind: "linked", weight: 1.0 },
    { a: 9, b: 13, kind: "learned", weight: 0.4 },
  ];

  const stageW = 800;
  const stageH = 600;
  const layout = layoutGraph(nodes, edges, { width: stageW, height: stageH });
  const visible = selectVisibleLabelIds(layout.nodes, null, 20);
  const fit = computeFitTransform(layout.nodes, stageW, stageH, {
    visibleLabelIds: visible,
    fillRatio: 0.85,
  });

  let visMinX = Infinity;
  let visMaxX = -Infinity;
  let visMinY = Infinity;
  let visMaxY = -Infinity;

  for (const n of layout.nodes) {
    const sx = n.x * fit.scale + fit.tx;
    const sy = n.y * fit.scale + fit.ty;
    const halfLabel = estimateLabelHalfWidth(truncateGraphLabel(n.title));
    const left = sx - Math.max(n.radius + 6, halfLabel);
    const right = sx + Math.max(n.radius + 6, halfLabel);
    const top = sy - (n.radius + 6);
    const bottom = sy + (n.radius + 20);

    assert.ok(left >= 0, `label clipped on left for "${n.title}" (left=${left.toFixed(1)})`);
    assert.ok(right <= stageW, `label clipped on right for "${n.title}" (right=${right.toFixed(1)})`);
    assert.ok(top >= 0, `node clipped on top for "${n.title}" (top=${top.toFixed(1)})`);
    assert.ok(bottom <= stageH, `label clipped on bottom for "${n.title}" (bottom=${bottom.toFixed(1)})`);

    visMinX = Math.min(visMinX, left);
    visMaxX = Math.max(visMaxX, right);
    visMinY = Math.min(visMinY, top);
    visMaxY = Math.max(visMaxY, bottom);
  }

  const fillFraction = Math.max((visMaxX - visMinX) / stageW, (visMaxY - visMinY) / stageH);
  assert.ok(
    fillFraction >= 0.8 && fillFraction <= 0.88,
    `expected Fit to fill ~85% of stage, got ${(fillFraction * 100).toFixed(1)}%`,
  );
});

test("layoutMiniGraph caps at 12 nodes total and places higher-activation nodes closer to centre", () => {
  const suggestions = Array.from({ length: 15 }, (_, idx) => ({
    id: idx + 10,
    title: `Related ${idx + 1}`,
    activation: 1 / (idx + 1),
    edgeKind: idx % 2 === 0 ? "learned" : "linked",
  }));

  const layout = layoutMiniGraph({ id: 1, title: "Open note" }, suggestions, 300, 170);
  assert.equal(layout.nodes.length, MINI_GRAPH_MAX_NODES - 1);
  assert.equal(layout.center.x, 150);
  assert.equal(layout.center.y, 85);

  for (const node of layout.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    assert.ok(node.x > 10 && node.x < 290, `x out of bounds: ${node.x}`);
    assert.ok(node.y > 10 && node.y < 160, `y out of bounds: ${node.y}`);
    assert.ok(node.distance > 18, `node too close to centre: ${node.distance}`);
  }

  // Compare normalised elliptical radial fraction: strongest suggestion sits strictly closer than weakest.
  const first = layout.nodes[0];
  const last = layout.nodes[layout.nodes.length - 1];
  const normR = (n) => Math.hypot((n.x - layout.cx) / 114, (n.y - layout.cy) / 63);
  assert.ok(
    normR(first) < normR(last),
    `expected highest activation (${normR(first).toFixed(3)}) closer than lowest (${normR(last).toFixed(3)})`,
  );
});

test("layoutMiniGraph spaces 7 suggestions at 296x170 with >= 30px pairwise and >= 28px centre clearance", () => {
  const cases = [
    [
      { id: 101, title: "Hebbian co-activation", activation: 0.92, edgeKind: "learned" },
      { id: 102, title: "SQLite FTS5 ranking", activation: 0.78, edgeKind: "linked" },
      { id: 103, title: "Session dwell timer", activation: 0.64, edgeKind: "learned" },
      { id: 104, title: "WAL concurrency checklist", activation: 0.51, edgeKind: "linked" },
      { id: 105, title: "MCP stdio protocol", activation: 0.39, edgeKind: "learned" },
      { id: 106, title: "Obsidian wikilink import", activation: 0.27, edgeKind: "via" },
      { id: 107, title: "Git co-change benchmark", activation: 0.16, edgeKind: "via" },
    ],
    // Tied activations are the tightest radial case because all nodes sit near the inner orbit.
    Array.from({ length: 7 }, (_, idx) => ({
      id: 201 + idx,
      title: `Equal ${idx + 1}`,
      activation: 0.5,
      edgeKind: idx % 2 === 0 ? "learned" : "linked",
    })),
  ];

  for (const suggestions of cases) {
    const layout = layoutMiniGraph({ id: 1, title: "Open note" }, suggestions, 296, 170);
    assert.equal(layout.nodes.length, 7);

    for (const node of layout.nodes) {
      const centreDist = Math.hypot(node.x - layout.cx, node.y - layout.cy);
      assert.ok(
        centreDist >= 28,
        `node ${node.id} too close to centre: ${centreDist.toFixed(1)}px`,
      );
    }

    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        const a = layout.nodes[i];
        const b = layout.nodes[j];
        const pairDist = Math.hypot(a.x - b.x, a.y - b.y);
        assert.ok(
          pairDist >= 30,
          `nodes ${a.id} and ${b.id} too close: ${pairDist.toFixed(1)}px`,
        );
      }
    }

    assert.ok(layout.nodes.some((n) => n.x < layout.cx - 20), "expected nodes on left half");
    assert.ok(layout.nodes.some((n) => n.x > layout.cx + 20), "expected nodes on right half");
  }

  const graded = layoutMiniGraph({ id: 1, title: "Open note" }, cases[0], 296, 170);
  const normR = (n) => Math.hypot((n.x - graded.cx) / 104, (n.y - graded.cy) / 59);
  assert.ok(
    normR(graded.nodes[0]) < normR(graded.nodes[graded.nodes.length - 1]),
    "expected higher activation closer than lower activation",
  );
});
