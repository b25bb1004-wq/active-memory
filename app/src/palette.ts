// Pure command-palette action registry and filtering logic.
// Zero DOM access; safe to run directly in Node unit tests.

export type PaletteActionId = "new" | "import" | "resync" | "connect" | "graph";

export interface PaletteAction {
  id: PaletteActionId;
  label: string;
  description: string;
  keywords: readonly string[];
  shortcut?: string;
  icon: string;
  disabled?: boolean;
}

export function createPaletteActions(options: {
  canResync: boolean;
  graphOpen: boolean;
}): PaletteAction[] {
  return [
    {
      id: "new",
      label: "New memory",
      description: "Create a blank Markdown note",
      keywords: ["create", "add", "draft", "write", "note"],
      shortcut: "Ctrl+N",
      icon: "plus",
    },
    {
      id: "import",
      label: "Import folder",
      description: "Index an Obsidian or Markdown folder",
      keywords: ["obsidian", "markdown", "vault", "files", "open", "directory"],
      icon: "folder",
    },
    {
      id: "resync",
      label: "Re-sync",
      description: options.canResync
        ? "Re-import the last connected folder"
        : "Import a folder first to enable re-sync",
      keywords: ["refresh", "reload", "sync", "folder", "update"],
      icon: "refresh",
      disabled: !options.canResync,
    },
    {
      id: "connect",
      label: "Connect AI",
      description: "Copy MCP setup for Claude Desktop, Claude Code, or Cursor",
      keywords: ["mcp", "claude", "cursor", "setup", "config", "ai"],
      icon: "plug",
    },
    {
      id: "graph",
      label: "Graph view",
      description: options.graphOpen ? "Return to reading view" : "Inspect connections visually",
      keywords: ["network", "map", "nodes", "edges", "visual", "links"],
      icon: "network",
    },
  ];
}

function subsequenceScore(needle: string, haystack: string): number {
  let ni = 0;
  let prevMatch = -1;
  let contiguous = 0;

  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) {
      if (prevMatch === hi - 1) {
        contiguous += 1;
      }
      prevMatch = hi;
      ni += 1;
    }
  }
  if (ni !== needle.length) return 0;
  return 10 + contiguous * 2;
}

function scoreToken(token: string, action: PaletteAction): number {
  const label = action.label.toLowerCase();
  if (label === token) return 120;
  if (label.startsWith(token)) return 100;

  const words = label.split(/[\s-]+/);
  if (words.some((w) => w.startsWith(token))) return 85;
  if (label.includes(token)) return 70;

  for (const kw of action.keywords) {
    const low = kw.toLowerCase();
    if (low === token) return 62;
    if (low.startsWith(token)) return 54;
    if (low.includes(token)) return 42;
  }

  const desc = action.description.toLowerCase();
  if (desc.includes(token)) return 28;

  const sub = subsequenceScore(token, label);
  if (sub > 0) return sub;

  return 0;
}

/**
 * Filters and ranks command palette actions against a user query.
 * Every whitespace-separated token must match the action's label, keywords, or description.
 */
export function filterPaletteActions(
  actions: ReadonlyArray<PaletteAction>,
  query: string,
): PaletteAction[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return [...actions];
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const scored: Array<{ action: PaletteAction; score: number; index: number }> = [];

  for (let i = 0; i < actions.length; i += 1) {
    const action = actions[i];
    let total = 0;
    let matchedAll = true;
    for (const token of tokens) {
      const s = scoreToken(token, action);
      if (s === 0) {
        matchedAll = false;
        break;
      }
      total += s;
    }
    if (matchedAll) {
      scored.push({ action, score: total, index: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.action);
}
