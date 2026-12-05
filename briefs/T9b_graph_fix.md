# Task T9b for Gemini Neon: fix two graph view defects (retry of T9, everything else in T9 passed)

Read `AGENTS.md` first. Files you may edit: `app/src/graph.ts`, `app/src/main.ts`, `app/src/styles.css`, `app/tests/graph.test.mjs`. No new dependencies. Every shell command in the foreground.

Claude drove the real app with 14 notes in two unconnected groups (5 ML notes, 9 trip/coffee notes) and clicked "Most used", then Fit. Two defects:

1. **Unconnected groups fly apart.** The two groups ended in opposite corners of the stage with an empty middle, so after Fit everything is tiny. Fruchterman-Reingold repulsion has nothing holding separate components together. Fix: add a weak gravity toward the centre for every node (or lay out each connected component separately and pack them side by side), keeping the layout deterministic. Add a test in `app/tests/graph.test.mjs`: two disconnected triangles; the distance between the two component centroids must be at most 3 times the larger component's diameter, and no two nodes may share a position.

2. **Labels and nodes shrink with zoom.** After Fit, labels were unreadable (a few pixels high) and nodes were dots. Labels must stay 12 px and node radii between 5 and 14 px on screen at any zoom (counter-scale them by 1/zoom, or draw them in a layer that is positioned but not scaled). When the graph has 30 nodes or fewer, label every node; above that keep the current rule (focus plus the 20 most used, others on hover and focus). Labels must not be clipped at the stage edge after Fit (leave padding for them).

Fit should make the graph fill about 85 percent of the stage.

Done means: `tools/suit.cmd apptest` passes with the new test and `tools/suit.cmd app` passes. Report at most 10 lines. Claude will screenshot the graph again in the real app.
