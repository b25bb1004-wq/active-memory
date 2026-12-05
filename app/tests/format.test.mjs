import test from "node:test";
import assert from "node:assert/strict";
import { findLearnedUpdates, formatLearnedToast, groupConnections } from "../src/format.ts";

test("groupConnections merges linked and learned edges for the same neighbor", () => {
  const edges = [
    { other: 2, other_title: "Hebbian", kind: "link", weight: 1.0, count: 1 },
    { other: 2, other_title: "Hebbian", kind: "hebb", weight: 0.74, count: 6 },
    { other: 3, other_title: "SQLite", kind: "link", weight: 1.0, count: 1 },
    { other: 5, other_title: "MCP", kind: "hebb", weight: 0.36, count: 2 },
  ];

  const grouped = groupConnections(edges);
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].other, 2);
  assert.ok(grouped[0].linkEdge);
  assert.ok(grouped[0].hebbEdge);
  assert.equal(grouped[0].hebbEdge.count, 6);
  assert.equal(grouped[1].other, 3);
  assert.equal(grouped[1].hebbEdge, null);
  assert.equal(grouped[2].other, 5);
  assert.equal(grouped[2].linkEdge, null);
});

test("formatLearnedToast formats single and multi-edge learning updates", () => {
  const before = [
    { other: 2, other_title: "Note B", kind: "hebb", weight: 0.2, count: 1 },
    { other: 3, other_title: "Note C", kind: "link", weight: 1.0, count: 1 },
  ];

  // No count increase -> null
  assert.equal(formatLearnedToast(before, before, "Note A"), null);

  // Single learned edge rose in count
  const afterOne = [
    { other: 2, other_title: "Note B", kind: "hebb", weight: 0.36, count: 2 },
    { other: 3, other_title: "Note C", kind: "link", weight: 1.0, count: 1 },
  ];
  assert.equal(
    formatLearnedToast(before, afterOne, "Note A"),
    "Note A ↔ Note B, used together 2x",
  );
  assert.deepEqual(findLearnedUpdates(before, afterOne), [
    { other: 2, otherTitle: "Note B", count: 2, weight: 0.36 },
  ]);

  // Multiple learned edges added/updated at once
  const afterMany = [
    { other: 2, other_title: "Note B", kind: "hebb", weight: 0.36, count: 2 },
    { other: 3, other_title: "Note C", kind: "hebb", weight: 0.2, count: 1 },
    { other: 4, other_title: "Note D", kind: "hebb", weight: 0.2, count: 1 },
  ];
  assert.equal(
    formatLearnedToast(before, afterMany, "Note A"),
    "Learned 3 links from this session",
  );
});
