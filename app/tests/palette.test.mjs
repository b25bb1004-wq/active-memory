import test from "node:test";
import assert from "node:assert/strict";
import { createPaletteActions, filterPaletteActions } from "../src/palette.ts";

test("createPaletteActions exposes all five actions and reflects resync availability", () => {
  const withoutFolder = createPaletteActions({ canResync: false, graphOpen: false });
  assert.deepEqual(
    withoutFolder.map((a) => a.id),
    ["new", "import", "resync", "connect", "graph"],
  );
  assert.equal(withoutFolder.find((a) => a.id === "resync")?.disabled, true);

  const withFolder = createPaletteActions({ canResync: true, graphOpen: true });
  assert.equal(withFolder.find((a) => a.id === "resync")?.disabled, false);
});

test("filterPaletteActions returns all actions on empty or whitespace query", () => {
  const actions = createPaletteActions({ canResync: true, graphOpen: false });
  assert.deepEqual(
    filterPaletteActions(actions, "").map((a) => a.id),
    ["new", "import", "resync", "connect", "graph"],
  );
  assert.deepEqual(
    filterPaletteActions(actions, "   ").map((a) => a.id),
    ["new", "import", "resync", "connect", "graph"],
  );
});

test("filterPaletteActions matches label prefixes, keywords, multi-word queries, and fuzzy input", () => {
  const actions = createPaletteActions({ canResync: true, graphOpen: false });

  // Direct label prefix ranks first.
  const graphHits = filterPaletteActions(actions, "graph");
  assert.equal(graphHits[0]?.id, "graph");

  // Keyword match ("mcp" -> Connect AI, "obsidian" -> Import folder).
  assert.deepEqual(
    filterPaletteActions(actions, "mcp").map((a) => a.id),
    ["connect"],
  );
  assert.deepEqual(
    filterPaletteActions(actions, "obsidian").map((a) => a.id),
    ["import"],
  );

  // Multi-token AND filtering.
  assert.deepEqual(
    filterPaletteActions(actions, "folder sync").map((a) => a.id),
    ["resync"],
  );

  // Case-insensitive and ordered fuzzy subsequence on label ("gvw" -> Graph view).
  assert.equal(filterPaletteActions(actions, "GVW")[0]?.id, "graph");

  // Unmatched query yields empty array.
  assert.deepEqual(filterPaletteActions(actions, "zzzz-no-action"), []);
});

test("filterPaletteActions ranks exact label prefix ahead of description/keyword matches", () => {
  const actions = createPaletteActions({ canResync: true, graphOpen: false });
  // Both "Import folder" and "Re-sync" mention "folder", but "Import folder" has it in its label.
  const hits = filterPaletteActions(actions, "folder");
  assert.equal(hits[0]?.id, "import");
  assert.ok(hits.some((a) => a.id === "resync"));
});
