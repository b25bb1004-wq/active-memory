import type { Edge, ImportReport, Reason, Stats } from "./types";

export interface GroupedConnection {
  other: number;
  otherTitle: string;
  linkEdge: Edge | null;
  hebbEdge: Edge | null;
  totalWeight: number;
}

export function formatStats(stats: Stats): string {
  const memLabel = stats.memories === 1 ? "memory" : "memories";
  const linkLabel = stats.links === 1 ? "link" : "links";
  return `${stats.memories} ${memLabel} \u00B7 ${stats.links} ${linkLabel} \u00B7 ${stats.hebb_edges} learned`;
}

export function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(timestampMs).toLocaleDateString();
}

export function formatReason(reason: Reason): string {
  const title = reason.with_title?.trim() || "another memory";
  switch (reason.kind) {
    case "used_together":
      return `Used together ${reason.count ?? 1}x with ${title}`;
    case "linked":
      return `Linked from ${title}`;
    case "via":
      return `Via ${title}`;
    case "matches_search":
      return "Matches your search";
    default:
      return title;
  }
}

export function formatWeight(weight: number): string {
  return weight.toFixed(2);
}

export function formatImportSummary(report: ImportReport): string {
  const parts = [
    `${report.added} added`,
    `${report.updated} updated`,
    `${report.links} links`,
  ];
  if (report.skipped > 0) {
    parts.push(`${report.skipped} skipped`);
  }
  return `Imported: ${parts.join(", ")}`;
}

export function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function groupConnections(edges: ReadonlyArray<Edge>): GroupedConnection[] {
  const byOther = new Map<number, GroupedConnection>();
  for (const edge of edges) {
    let group = byOther.get(edge.other);
    if (!group) {
      group = {
        other: edge.other,
        otherTitle: edge.other_title,
        linkEdge: null,
        hebbEdge: null,
        totalWeight: 0,
      };
      byOther.set(edge.other, group);
    }
    if (edge.kind === "link") {
      group.linkEdge = edge;
    } else if (edge.kind === "hebb") {
      group.hebbEdge = edge;
    }
    group.totalWeight += edge.weight;
  }
  return Array.from(byOther.values()).sort(
    (a, b) => b.totalWeight - a.totalWeight || a.other - b.other,
  );
}

export interface LearnedUpdate {
  other: number;
  otherTitle: string;
  count: number;
  weight: number;
}

export function findLearnedUpdates(
  before: ReadonlyArray<Edge>,
  after: ReadonlyArray<Edge>,
): LearnedUpdate[] {
  const prevCounts = new Map<number, number>();
  for (const edge of before) {
    if (edge.kind === "hebb") {
      prevCounts.set(edge.other, edge.count);
    }
  }
  return after
    .filter((edge) => edge.kind === "hebb" && edge.count > (prevCounts.get(edge.other) ?? 0))
    .map((edge) => ({
      other: edge.other,
      otherTitle: edge.other_title,
      count: edge.count,
      weight: edge.weight,
    }));
}

export function formatLearnedToast(
  before: ReadonlyArray<Edge>,
  after: ReadonlyArray<Edge>,
  currentTitle: string,
): string | null {
  const changed = findLearnedUpdates(before, after);
  if (changed.length === 0) return null;
  if (changed.length === 1) {
    const e = changed[0];
    return `${currentTitle} \u2194 ${e.otherTitle}, used together ${e.count}x`;
  }
  return `Learned ${changed.length} links from this session`;
}
