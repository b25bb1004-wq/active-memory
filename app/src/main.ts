import { api, pickDirectory } from "./api";
import {
  basename,
  formatImportSummary,
  formatLearnedToast,
  formatReason,
  formatRelativeTime,
  formatStats,
  formatWeight,
  groupConnections,
} from "./format";
import {
  computeFitTransform,
  layoutGraph,
  selectVisibleLabelIds,
  truncateGraphLabel,
  type FitTransform,
  type GraphLayout,
  type Point,
} from "./graph";
import { createIcon, type IconName } from "./icons";
import { plainSnippet, renderMarkdown } from "./markdown";
import type {
  Edge,
  GraphData,
  Hit,
  McpConfig,
  Memory,
  MemorySummary,
  Stats,
  Suggestion,
} from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";
const SEARCH_DEBOUNCE_MS = 150;
const DWELL_USE_MS = 5000;
const POLL_INTERVAL_MS = 1500;
const TRAIL_STALE_CHECK_MS = 30_000;
const SESSION_WINDOW_MS = 30 * 60 * 1000;
const RECENT_LIMIT = 60;
const SEARCH_LIMIT = 30;
const RECALL_LIMIT = 8;
const GRAPH_LIMIT = 120;
const GRAPH_MIN_SCALE = 0.15;
const GRAPH_FIT_MAX_SCALE = 3.0;
const GRAPH_MAX_SCALE = 4.0;

type ListMode = "recent" | "search";
type EditorMode = "read" | "edit";
type GraphScope = "around" | "most_used";

interface SessionTrailEntry {
  id: number;
  title: string;
  usedAt: number;
}

type GraphTransform = FitTransform;

interface RenderedGraphEdge {
  line: SVGLineElement;
  p1: Point;
  p2: Point;
  dualOffset: number;
}

interface RenderedGraphNode {
  id: number;
  x: number;
  y: number;
  g: SVGGElement;
  label: SVGTextElement;
  isLabeled: boolean;
}

interface AppModel {
  mode: ListMode;
  query: string;
  recent: MemorySummary[];
  hits: Hit[];
  activeListIndex: number;
  openMemory: Memory | null;
  isNewDraft: boolean;
  editorMode: EditorMode;
  savedTitle: string;
  savedBody: string;
  markedUsedForOpen: boolean;
  neighbors: Edge[];
  neighborsForId: number | null;
  suggestions: Suggestion[];
  sessionTrail: SessionTrailEntry[];
  stats: Stats | null;
  lastImportDir: string | null;
  lastDataVersion: number | null;
  recallDrawerOpen: boolean;
  linkPickerOpen: boolean;
  pendingNavigation: (() => void) | null;
  lastModalTrigger: HTMLElement | null;
  graphOpen: boolean;
  graphScope: GraphScope;
  graphFocusId: number | null;
  graphData: GraphData | null;
  graphLayout: GraphLayout | null;
  graphPositions: Map<number, Point>;
  graphTransform: GraphTransform;
}

const state: AppModel = {
  mode: "recent",
  query: "",
  recent: [],
  hits: [],
  activeListIndex: -1,
  openMemory: null,
  isNewDraft: false,
  editorMode: "read",
  savedTitle: "",
  savedBody: "",
  markedUsedForOpen: false,
  neighbors: [],
  neighborsForId: null,
  suggestions: [],
  sessionTrail: [],
  stats: null,
  lastImportDir: null,
  lastDataVersion: null,
  recallDrawerOpen: false,
  linkPickerOpen: false,
  pendingNavigation: null,
  lastModalTrigger: null,
  graphOpen: false,
  graphScope: "most_used",
  graphFocusId: null,
  graphData: null,
  graphLayout: null,
  graphPositions: new Map(),
  graphTransform: { tx: 0, ty: 0, scale: 1 },
};

let searchTimer: number | null = null;
let dwellTimer: number | null = null;
let toastTimer: number | null = null;
let polling = false;
let searchSeq = 0;
let openSeq = 0;
let graphSeq = 0;
let panState: { pointerId: number; lastX: number; lastY: number } | null = null;
let renderedGraphEdges: RenderedGraphEdge[] = [];
let renderedGraphNodes: RenderedGraphNode[] = [];
let lastRenderedGraphScale = 1;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

function bySvgId<T extends SVGElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required SVG element #${id}`);
  }
  return el as unknown as T;
}

const dom = {
  brandIcon: byId<HTMLElement>("brand-icon"),
  btnNew: byId<HTMLButtonElement>("btn-new"),
  btnImport: byId<HTMLButtonElement>("btn-import"),
  btnResync: byId<HTMLButtonElement>("btn-resync"),
  btnConnect: byId<HTMLButtonElement>("btn-connect"),
  btnGraph: byId<HTMLButtonElement>("btn-graph"),
  statsLine: byId<HTMLElement>("stats-line"),
  btnToggleRecall: byId<HTMLButtonElement>("btn-toggle-recall"),
  recallToggleCount: byId<HTMLElement>("recall-toggle-count"),

  searchInput: byId<HTMLInputElement>("search-input"),
  searchKbd: byId<HTMLElement>("search-kbd"),
  btnClearSearch: byId<HTMLButtonElement>("btn-clear-search"),
  listHeading: byId<HTMLElement>("list-heading"),
  listCount: byId<HTMLElement>("list-count"),
  memoryList: byId<HTMLUListElement>("memory-list"),
  listEmpty: byId<HTMLElement>("list-empty"),
  leftStats: byId<HTMLElement>("left-stats"),

  sessionTrail: byId<HTMLElement>("session-trail"),
  sessionTrailChips: byId<HTMLElement>("session-trail-chips"),

  emptyState: byId<HTMLElement>("empty-state"),
  emptyImport: byId<HTMLButtonElement>("empty-import"),
  emptyNew: byId<HTMLButtonElement>("empty-new"),
  emptyConnect: byId<HTMLButtonElement>("empty-connect"),

  editorView: byId<HTMLElement>("editor-view"),
  unsavedBanner: byId<HTMLElement>("unsaved-banner"),
  btnGuardSave: byId<HTMLButtonElement>("btn-guard-save"),
  btnGuardDiscard: byId<HTMLButtonElement>("btn-guard-discard"),
  btnGuardCancel: byId<HTMLButtonElement>("btn-guard-cancel"),
  editorMeta: byId<HTMLElement>("editor-meta"),
  unsavedMarker: byId<HTMLElement>("unsaved-marker"),
  btnEdit: byId<HTMLButtonElement>("btn-edit"),
  btnSave: byId<HTMLButtonElement>("btn-save"),
  btnCancelEdit: byId<HTMLButtonElement>("btn-cancel-edit"),
  btnDiscardDraft: byId<HTMLButtonElement>("btn-discard-draft"),
  btnDelete: byId<HTMLButtonElement>("btn-delete"),
  deleteConfirm: byId<HTMLElement>("delete-confirm"),
  btnDeleteConfirm: byId<HTMLButtonElement>("btn-delete-confirm"),
  btnDeleteCancel: byId<HTMLButtonElement>("btn-delete-cancel"),
  readContent: byId<HTMLElement>("read-content"),
  readTitle: byId<HTMLElement>("read-title"),
  readBody: byId<HTMLElement>("read-body"),
  readEmpty: byId<HTMLElement>("read-empty"),
  editContent: byId<HTMLElement>("edit-content"),
  editorTitle: byId<HTMLInputElement>("editor-title"),
  editorBodyWrap: byId<HTMLElement>("editor-body-wrap"),
  editorBody: byId<HTMLTextAreaElement>("editor-body"),

  connectionsSection: byId<HTMLElement>("connections-section"),
  connectionsCount: byId<HTMLElement>("connections-count"),
  btnAddLink: byId<HTMLButtonElement>("btn-add-link"),
  linkPicker: byId<HTMLElement>("link-picker"),
  linkSearch: byId<HTMLInputElement>("link-search"),
  btnCloseLinkPicker: byId<HTMLButtonElement>("btn-close-link-picker"),
  linkCandidates: byId<HTMLUListElement>("link-candidates"),
  connectionsList: byId<HTMLUListElement>("connections-list"),
  connectionsEmpty: byId<HTMLElement>("connections-empty"),

  graphView: byId<HTMLElement>("graph-view"),
  btnGraphAround: byId<HTMLButtonElement>("btn-graph-around"),
  btnGraphMostUsed: byId<HTMLButtonElement>("btn-graph-most-used"),
  graphMeta: byId<HTMLElement>("graph-meta"),
  btnGraphZoomOut: byId<HTMLButtonElement>("btn-graph-zoom-out"),
  btnGraphZoomIn: byId<HTMLButtonElement>("btn-graph-zoom-in"),
  btnGraphFit: byId<HTMLButtonElement>("btn-graph-fit"),
  graphSvg: bySvgId<SVGSVGElement>("graph-svg"),
  graphViewport: bySvgId<SVGGElement>("graph-viewport"),
  graphEmpty: byId<HTMLElement>("graph-empty"),
  graphHint: byId<HTMLElement>("graph-hint"),

  recallBackdrop: byId<HTMLElement>("recall-backdrop"),
  recallPane: byId<HTMLElement>("recall-pane"),
  recallCount: byId<HTMLElement>("recall-count"),
  btnCloseRecall: byId<HTMLButtonElement>("btn-close-recall"),
  recallContext: byId<HTMLElement>("recall-context"),
  recallList: byId<HTMLUListElement>("recall-list"),
  recallEmpty: byId<HTMLElement>("recall-empty"),

  statusToast: byId<HTMLElement>("status-toast"),

  connectModal: byId<HTMLElement>("connect-modal"),
  btnCloseModal: byId<HTMLButtonElement>("btn-close-modal"),
  modalMissingExe: byId<HTMLElement>("modal-missing-exe"),
  modalDbPath: byId<HTMLElement>("modal-db-path"),
  snippetClaudeDesktop: byId<HTMLElement>("snippet-claude-desktop"),
  snippetClaudeCode: byId<HTMLElement>("snippet-claude-code"),
  snippetCursor: byId<HTMLElement>("snippet-cursor"),
};

function mountStaticIcons(): void {
  dom.brandIcon.appendChild(createIcon("brand", 18));
  dom.btnClearSearch.appendChild(createIcon("x", 14));
  dom.btnCloseLinkPicker.appendChild(createIcon("x", 14));
  dom.btnCloseRecall.appendChild(createIcon("x", 16));
  dom.btnCloseModal.appendChild(createIcon("x", 16));
  dom.btnGraphZoomOut.appendChild(createIcon("minus", 14));
  dom.btnGraphZoomIn.appendChild(createIcon("plus", 14));

  const holders = Array.from(document.querySelectorAll<HTMLElement>("[data-icon]"));
  for (const holder of holders) {
    const name = holder.dataset.icon as IconName | undefined;
    if (!name) continue;
    const size = holder.classList.contains("action-card-icon")
      ? 20
      : holder.classList.contains("session-trail-info")
        ? 13
        : 15;
    holder.appendChild(createIcon(name, size));
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function showToast(
  message: string,
  tone: "info" | "error" | "learned" = "info",
): void {
  dom.statusToast.textContent = message;
  dom.statusToast.dataset.tone = tone;
  dom.statusToast.hidden = false;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  const duration = tone === "error" ? 5000 : tone === "learned" ? 4200 : 3200;
  toastTimer = window.setTimeout(() => {
    dom.statusToast.hidden = true;
    toastTimer = null;
  }, duration);
}

function isEditorOpen(): boolean {
  return state.openMemory !== null || state.isNewDraft;
}

function isEditing(): boolean {
  return isEditorOpen() && state.editorMode === "edit";
}

function isDirty(): boolean {
  if (!isEditing()) return false;
  return dom.editorTitle.value !== state.savedTitle || dom.editorBody.value !== state.savedBody;
}

function isTextInputElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return (el as HTMLElement).isContentEditable === true;
}

function syncBodyGrow(): void {
  dom.editorBodyWrap.dataset.replicatedValue = `${dom.editorBody.value}\n`;
}

function cancelDwellTimer(): void {
  if (dwellTimer !== null) {
    window.clearTimeout(dwellTimer);
    dwellTimer = null;
  }
}

function scheduleDwellUse(memoryId: number): void {
  cancelDwellTimer();
  state.markedUsedForOpen = false;
  dwellTimer = window.setTimeout(() => {
    dwellTimer = null;
    void recordUseIfCurrent(memoryId);
  }, DWELL_USE_MS);
}

async function syncDataVersion(): Promise<void> {
  try {
    state.lastDataVersion = await api.dataVersion();
  } catch {
    // Non-fatal; next poll will re-establish baseline.
  }
}

function recordSessionTrail(id: number, title: string): void {
  const existingIdx = state.sessionTrail.findIndex((entry) => entry.id === id);
  if (existingIdx >= 0) {
    state.sessionTrail.splice(existingIdx, 1);
  }
  state.sessionTrail.push({ id, title, usedAt: Date.now() });
  renderSessionTrail();
  dom.sessionTrailChips.scrollLeft = dom.sessionTrailChips.scrollWidth;
}

function updateSessionTrailTitle(id: number, title: string): void {
  const entry = state.sessionTrail.find((e) => e.id === id);
  if (entry && entry.title !== title) {
    entry.title = title;
    renderSessionTrail();
  }
}

function removeFromSessionTrail(id: number): void {
  const before = state.sessionTrail.length;
  state.sessionTrail = state.sessionTrail.filter((e) => e.id !== id);
  if (state.sessionTrail.length !== before) {
    renderSessionTrail();
  }
}

function renderSessionTrail(): void {
  if (state.sessionTrail.length === 0) {
    dom.sessionTrail.hidden = true;
    dom.sessionTrailChips.replaceChildren();
    return;
  }

  dom.sessionTrail.hidden = false;
  dom.sessionTrailChips.replaceChildren();
  const now = Date.now();
  const openId = !state.graphOpen ? (state.openMemory?.id ?? null) : null;

  for (const entry of state.sessionTrail) {
    const stale = now - entry.usedAt > SESSION_WINDOW_MS;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = stale ? "trail-chip is-stale" : "trail-chip";
    btn.textContent = entry.title;
    btn.title = stale
      ? "Older than 30 min: no longer links with new uses"
      : entry.title;
    if (openId === entry.id) {
      btn.setAttribute("aria-current", "true");
    }
    btn.addEventListener("click", () => {
      guardUnsaved(() => void openMemoryById(entry.id));
    });
    dom.sessionTrailChips.appendChild(btn);
  }
}

async function recordUseIfCurrent(memoryId: number): Promise<void> {
  if (state.openMemory?.id !== memoryId || state.markedUsedForOpen) {
    return;
  }
  state.markedUsedForOpen = true;
  try {
    const beforeNeighbors =
      state.neighborsForId === memoryId
        ? state.neighbors
        : await api.neighbors(memoryId);
    if (state.openMemory?.id !== memoryId) {
      return;
    }

    await api.markUsed(memoryId);
    const [updated, afterNeighbors] = await Promise.all([
      api.getMemory(memoryId),
      api.neighbors(memoryId),
    ]);
    const currentTitle = updated?.title ?? state.openMemory?.title ?? "Memory";
    recordSessionTrail(memoryId, currentTitle);

    if (state.openMemory?.id === memoryId) {
      if (updated) {
        state.openMemory = updated;
        renderEditorMeta();
      }
      state.neighbors = afterNeighbors;
      state.neighborsForId = memoryId;
      renderConnections();
      if (state.linkPickerOpen) {
        renderLinkCandidates();
      }
    }

    const learnedToast = formatLearnedToast(beforeNeighbors, afterNeighbors, currentTitle);
    if (learnedToast) {
      showToast(learnedToast, "learned");
    }

    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(true),
      refreshRecall(),
      state.graphOpen ? refreshGraph(true) : Promise.resolve(),
    ]);
  } catch (err) {
    showToast(`Failed to record use: ${errorMessage(err)}`, "error");
  }
}

function updateDirtyUi(): void {
  const dirty = isDirty();
  const hasDraftContent =
    state.isNewDraft &&
    (dom.editorTitle.value.trim().length > 0 || dom.editorBody.value.trim().length > 0);
  dom.unsavedMarker.hidden = !dirty;
  dom.btnSave.disabled = !(dirty && (!state.isNewDraft || hasDraftContent));
  if (!dirty && state.pendingNavigation) {
    clearUnsavedGuard();
  }
}

function clearUnsavedGuard(): void {
  state.pendingNavigation = null;
  dom.unsavedBanner.hidden = true;
}

function guardUnsaved(nextAction: () => void): void {
  if (!isDirty()) {
    clearUnsavedGuard();
    nextAction();
    return;
  }
  state.pendingNavigation = nextAction;
  dom.unsavedBanner.hidden = false;
  dom.btnGuardSave.focus();
}

function renderStats(): void {
  const text = state.stats ? formatStats(state.stats) : "";
  dom.statsLine.textContent = text;
  dom.leftStats.textContent = text;
}

function renderResyncButton(): void {
  const folder = state.lastImportDir;
  dom.btnResync.disabled = !folder;
  dom.btnResync.title = folder
    ? `Re-sync ${folder}`
    : "Import a folder first to enable re-sync";
}

function currentListItems(): Array<{ id: number; title: string; snippet?: string; meta?: string }> {
  if (state.mode === "search") {
    return state.hits.map((h) => ({
      id: h.id,
      title: h.title,
      snippet: plainSnippet(h.snippet, h.title),
    }));
  }
  return state.recent.map((m) => ({
    id: m.id,
    title: m.title,
    meta: `${formatRelativeTime(m.updated_at)} \u00B7 ${m.uses} ${m.uses === 1 ? "use" : "uses"}`,
  }));
}

function renderList(): void {
  const items = currentListItems();
  dom.listHeading.textContent = state.mode === "search" ? "Results" : "Recent";
  dom.listCount.textContent = String(items.length);
  dom.btnClearSearch.hidden = state.query.length === 0;
  dom.searchKbd.hidden = state.query.length > 0;

  if (state.activeListIndex >= items.length) {
    state.activeListIndex = items.length - 1;
  }

  dom.memoryList.replaceChildren();
  if (items.length === 0) {
    dom.listEmpty.hidden = false;
    dom.listEmpty.replaceChildren();
    const p = document.createElement("p");
    p.className = "quiet-empty";
    p.textContent =
      state.mode === "search"
        ? `No memories match "${state.query.trim()}".`
        : "No memories yet.";
    dom.listEmpty.appendChild(p);
    if (state.mode === "search" && state.query.trim()) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-sm";
      btn.textContent = `Create "${state.query.trim()}"`;
      btn.addEventListener("click", () => {
        const title = state.query.trim();
        guardUnsaved(() => startNewDraft(title));
      });
      dom.listEmpty.appendChild(btn);
    }
    dom.searchInput.removeAttribute("aria-activedescendant");
    return;
  }

  dom.listEmpty.hidden = true;
  const openId = state.openMemory?.id ?? null;

  items.forEach((item, index) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.id = `mem-option-${item.id}`;
    li.setAttribute("aria-selected", String(index === state.activeListIndex));

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "memory-row";
    btn.dataset.index = String(index);
    btn.dataset.active = String(index === state.activeListIndex);
    if (openId === item.id) {
      btn.setAttribute("aria-current", "true");
    }

    const titleEl = document.createElement("span");
    titleEl.className = "memory-row-title";
    titleEl.textContent = item.title;
    btn.appendChild(titleEl);

    if (item.snippet) {
      const snipEl = document.createElement("span");
      snipEl.className = "memory-row-snippet";
      snipEl.textContent = item.snippet;
      btn.appendChild(snipEl);
    } else if (item.meta) {
      const metaEl = document.createElement("span");
      metaEl.className = "memory-row-meta";
      metaEl.textContent = item.meta;
      btn.appendChild(metaEl);
    }

    btn.addEventListener("focus", () => {
      if (state.activeListIndex !== index) {
        state.activeListIndex = index;
        syncActiveListDescendant(false);
      }
    });

    btn.addEventListener("click", () => {
      state.activeListIndex = index;
      guardUnsaved(() => void openMemoryById(item.id));
    });

    li.appendChild(btn);
    dom.memoryList.appendChild(li);
  });

  syncActiveListDescendant(false);
}

function syncActiveListDescendant(moveFocus: boolean): void {
  const items = currentListItems();
  const rows = Array.from(dom.memoryList.querySelectorAll<HTMLButtonElement>(".memory-row"));
  rows.forEach((row, idx) => {
    const active = idx === state.activeListIndex;
    row.dataset.active = String(active);
    row.parentElement?.setAttribute("aria-selected", String(active));
    if (active) {
      row.scrollIntoView({ block: "nearest" });
      if (moveFocus) {
        row.focus();
      }
    }
  });
  const activeItem = items[state.activeListIndex];
  if (activeItem) {
    dom.searchInput.setAttribute("aria-activedescendant", `mem-option-${activeItem.id}`);
  } else {
    dom.searchInput.removeAttribute("aria-activedescendant");
  }
}

function renderEditorMeta(): void {
  if (state.isNewDraft) {
    dom.editorMeta.textContent = "New memory draft";
    return;
  }
  const m = state.openMemory;
  if (!m) {
    dom.editorMeta.textContent = "";
    return;
  }
  const parts = [
    `${m.uses} ${m.uses === 1 ? "use" : "uses"}`,
    `Updated ${formatRelativeTime(m.updated_at)}`,
  ];
  if (m.source) {
    parts.push(basename(m.source));
  }
  dom.editorMeta.textContent = parts.join(" \u00B7 ");
  dom.editorMeta.title = m.source ?? "";
}

function renderReadView(): void {
  const m = state.openMemory;
  if (!m) {
    dom.readTitle.textContent = "";
    dom.readBody.replaceChildren();
    dom.readEmpty.hidden = true;
    return;
  }
  dom.readTitle.textContent = m.title;
  const html = renderMarkdown(m.body, m.title);
  // Safe: renderMarkdown HTML-escapes all untrusted source text and only emits allowlisted tags.
  dom.readBody.innerHTML = html;
  dom.readEmpty.hidden = html.length > 0;
}

function renderEditorShell(): void {
  dom.btnGraph.setAttribute("aria-pressed", String(state.graphOpen));

  if (state.graphOpen) {
    dom.emptyState.hidden = true;
    dom.editorView.hidden = true;
    dom.graphView.hidden = false;
    renderSessionTrail();
    return;
  }

  dom.graphView.hidden = true;
  const open = isEditorOpen();
  dom.emptyState.hidden = open;
  dom.editorView.hidden = !open;
  renderSessionTrail();

  if (!open) {
    clearUnsavedGuard();
    closeDeleteConfirm();
    closeLinkPicker();
    return;
  }

  const editing = state.editorMode === "edit";
  dom.readContent.hidden = editing;
  dom.editContent.hidden = !editing;
  dom.btnEdit.hidden = editing || state.isNewDraft;
  dom.btnSave.hidden = !editing;
  dom.btnCancelEdit.hidden = !editing || state.isNewDraft;
  dom.btnDelete.hidden = state.isNewDraft || !dom.deleteConfirm.hidden;
  dom.btnDiscardDraft.hidden = !state.isNewDraft;
  dom.connectionsSection.hidden = state.isNewDraft;

  if (state.isNewDraft) {
    closeDeleteConfirm();
    closeLinkPicker();
  }
  if (!editing) {
    clearUnsavedGuard();
    renderReadView();
  }
  renderEditorMeta();
  updateDirtyUi();
}

function enterEditMode(): void {
  if (state.graphOpen || !state.openMemory || state.isNewDraft || state.editorMode === "edit") {
    return;
  }
  state.editorMode = "edit";
  dom.editorTitle.value = state.openMemory.title;
  dom.editorBody.value = state.openMemory.body;
  syncBodyGrow();
  renderEditorShell();
  dom.editorBody.focus();
}

function exitEditMode(): void {
  if (!state.openMemory || state.isNewDraft) {
    return;
  }
  dom.editorTitle.value = state.savedTitle;
  dom.editorBody.value = state.savedBody;
  syncBodyGrow();
  state.editorMode = "read";
  renderEditorShell();
}

function openDeleteConfirm(): void {
  dom.btnDelete.hidden = true;
  dom.deleteConfirm.hidden = false;
  dom.btnDeleteCancel.focus();
}

function closeDeleteConfirm(): void {
  dom.deleteConfirm.hidden = true;
  if (state.openMemory && !state.isNewDraft) {
    dom.btnDelete.hidden = false;
  }
}

function renderConnections(): void {
  const groups = groupConnections(state.neighbors);
  dom.connectionsCount.textContent = String(groups.length);
  dom.connectionsList.replaceChildren();
  dom.connectionsEmpty.hidden = groups.length > 0;

  for (const group of groups) {
    const li = document.createElement("li");
    li.className = "conn-row";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "conn-open";
    openBtn.textContent = group.otherTitle;
    openBtn.title = group.otherTitle;
    openBtn.addEventListener("click", () => {
      guardUnsaved(() => void openMemoryById(group.other));
    });

    const meta = document.createElement("div");
    meta.className = "conn-meta";

    if (group.linkEdge) {
      const linkChip = document.createElement("span");
      linkChip.className = "chip";
      linkChip.textContent = "Linked";
      meta.appendChild(linkChip);
    }

    if (group.hebbEdge) {
      const learnedChip = document.createElement("span");
      learnedChip.className = "chip chip-accent";
      learnedChip.textContent = `Learned ${formatWeight(group.hebbEdge.weight)} \u00B7 ${group.hebbEdge.count}x`;
      learnedChip.title = "Learned from co-use (effective weight and count)";
      meta.appendChild(learnedChip);
    }

    const unlinkBtn = document.createElement("button");
    unlinkBtn.type = "button";
    unlinkBtn.className = "icon-btn icon-btn-danger";
    unlinkBtn.setAttribute("aria-label", `Unlink ${group.otherTitle}`);
    unlinkBtn.title = "Not related (unlink)";
    unlinkBtn.appendChild(createIcon("x", 14));
    unlinkBtn.addEventListener("click", () => {
      void handleUnlink(group.other, group.otherTitle);
    });
    meta.appendChild(unlinkBtn);

    li.appendChild(openBtn);
    li.appendChild(meta);
    dom.connectionsList.appendChild(li);
  }
}

function renderLinkCandidates(): void {
  const openId = state.openMemory?.id;
  if (!openId) return;
  const linkedIds = new Set(
    state.neighbors.filter((e) => e.kind === "link").map((e) => e.other),
  );
  const filter = dom.linkSearch.value.trim().toLowerCase();
  const candidates = state.recent.filter(
    (m) =>
      m.id !== openId &&
      !linkedIds.has(m.id) &&
      (filter.length === 0 || m.title.toLowerCase().includes(filter)),
  );

  dom.linkCandidates.replaceChildren();
  if (candidates.length === 0) {
    const li = document.createElement("li");
    li.className = "quiet-empty";
    li.textContent = "No matching memories available to link.";
    dom.linkCandidates.appendChild(li);
    return;
  }

  for (const item of candidates.slice(0, 12)) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "link-candidate-btn";
    btn.textContent = item.title;
    btn.addEventListener("click", () => {
      void handleAddLink(item.id, item.title);
    });
    li.appendChild(btn);
    dom.linkCandidates.appendChild(li);
  }
}

async function openLinkPicker(): Promise<void> {
  state.linkPickerOpen = true;
  dom.linkPicker.hidden = false;
  dom.btnAddLink.setAttribute("aria-expanded", "true");
  dom.linkSearch.value = "";
  try {
    state.recent = await api.listRecent(RECENT_LIMIT);
  } catch {
    // Fall back to cached recent list if refresh fails.
  }
  renderLinkCandidates();
  dom.linkSearch.focus();
}

function closeLinkPicker(): void {
  state.linkPickerOpen = false;
  dom.linkPicker.hidden = true;
  dom.btnAddLink.setAttribute("aria-expanded", "false");
}

function renderRecall(): void {
  const items = state.suggestions;
  dom.recallCount.textContent = String(items.length);
  dom.recallToggleCount.textContent = String(items.length);

  if (state.openMemory) {
    dom.recallContext.textContent = `Related to "${state.openMemory.title}"`;
  } else if (state.query.trim()) {
    dom.recallContext.textContent = `From search "${state.query.trim()}"`;
  } else {
    dom.recallContext.textContent = "From your links and what you use together";
  }

  dom.recallList.replaceChildren();

  if (items.length === 0) {
    dom.recallEmpty.hidden = false;
    if (state.openMemory) {
      dom.recallEmpty.textContent =
        "Nothing surfaced yet. Link notes or use related memories together to build pathways.";
    } else if (state.query.trim()) {
      dom.recallEmpty.textContent = "No additional connected memories surfaced beyond the direct hits.";
    } else {
      dom.recallEmpty.textContent =
        "Open a memory or type a search to see related memories come to mind.";
    }
    return;
  }

  dom.recallEmpty.hidden = true;
  const maxActivation = items.reduce((acc, s) => Math.max(acc, s.activation), 0);
  const canDismiss = state.openMemory !== null;

  for (const s of items) {
    const li = document.createElement("li");
    li.className = "suggestion-card";

    const head = document.createElement("div");
    head.className = "suggestion-head";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "suggestion-open";
    openBtn.textContent = s.title;
    openBtn.addEventListener("click", () => {
      setRecallDrawer(false);
      guardUnsaved(() => void openMemoryById(s.id));
    });
    head.appendChild(openBtn);

    if (canDismiss) {
      const dismissBtn = document.createElement("button");
      dismissBtn.type = "button";
      dismissBtn.className = "icon-btn icon-btn-danger suggestion-dismiss";
      dismissBtn.setAttribute("aria-label", `Not related: ${s.title}`);
      dismissBtn.title = "Not related";
      dismissBtn.appendChild(createIcon("x", 14));
      dismissBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void handleUnlink(s.id, s.title);
      });
      head.appendChild(dismissBtn);
    }

    li.appendChild(head);

    const cleanedSnippet = plainSnippet(s.snippet, s.title);
    if (cleanedSnippet) {
      const snip = document.createElement("p");
      snip.className = "suggestion-snippet";
      snip.textContent = cleanedSnippet;
      snip.addEventListener("click", () => {
        setRecallDrawer(false);
        guardUnsaved(() => void openMemoryById(s.id));
      });
      li.appendChild(snip);
    }

    const pct =
      maxActivation > 0 ? Math.min(100, Math.max(1, Math.round((s.activation / maxActivation) * 100))) : 0;

    const barRow = document.createElement("div");
    barRow.className = "act-row";

    const bar = document.createElement("progress");
    bar.className = "act-bar";
    bar.max = 100;
    bar.value = pct;
    bar.setAttribute("aria-label", `Activation ${pct}% relative to top suggestion`);
    barRow.appendChild(bar);

    li.appendChild(barRow);

    if (s.reasons.length > 0) {
      const reasonsEl = document.createElement("div");
      reasonsEl.className = "reason-list";
      for (const reason of s.reasons) {
        const text = formatReason(reason);
        const chip = document.createElement("span");
        chip.className = reason.kind === "used_together" ? "chip chip-accent" : "chip";
        chip.textContent = text;
        chip.title = text;
        reasonsEl.appendChild(chip);
      }
      li.appendChild(reasonsEl);
    }

    dom.recallList.appendChild(li);
  }
}

function setRecallDrawer(open: boolean): void {
  state.recallDrawerOpen = open;
  dom.recallPane.classList.toggle("is-open", open);
  dom.recallBackdrop.hidden = !open;
  dom.btnToggleRecall.setAttribute("aria-expanded", String(open));
  if (open) {
    dom.btnCloseRecall.focus();
  }
}

async function refreshStats(): Promise<void> {
  state.stats = await api.stats();
  renderStats();
}

async function refreshList(preserveActive = false): Promise<void> {
  const seq = ++searchSeq;
  const trimmed = state.query.trim();
  if (trimmed.length > 0) {
    const hits = await api.search(trimmed, SEARCH_LIMIT);
    if (seq !== searchSeq) return;
    state.mode = "search";
    state.hits = hits;
    if (!preserveActive) {
      state.activeListIndex = hits.length > 0 ? 0 : -1;
    }
  } else {
    const recent = await api.listRecent(RECENT_LIMIT);
    if (seq !== searchSeq) return;
    state.mode = "recent";
    state.recent = recent;
    state.hits = [];
    if (!preserveActive && state.openMemory) {
      state.activeListIndex = recent.findIndex((m) => m.id === state.openMemory?.id);
    }
  }
  renderList();
  if (state.linkPickerOpen) {
    renderLinkCandidates();
  }
}

async function refreshNeighbors(): Promise<void> {
  if (!state.openMemory) {
    state.neighbors = [];
    state.neighborsForId = null;
    renderConnections();
    return;
  }
  const id = state.openMemory.id;
  const edges = await api.neighbors(id);
  if (state.openMemory?.id !== id) return;
  state.neighbors = edges;
  state.neighborsForId = id;
  renderConnections();
  if (state.linkPickerOpen) {
    renderLinkCandidates();
  }
}

async function refreshRecall(): Promise<void> {
  if (state.openMemory) {
    const id = state.openMemory.id;
    const suggestions = await api.recall(
      { open_ids: [id], exclude_seeds: true },
      RECALL_LIMIT,
    );
    if (state.openMemory?.id !== id) return;
    state.suggestions = suggestions;
    renderRecall();
    if (state.graphOpen && state.graphLayout) {
      renderGraphSvg();
    }
    return;
  }

  const trimmed = state.query.trim();
  if (trimmed.length > 0) {
    const excludeIds = state.hits.map((h) => h.id);
    const suggestions = await api.recall(
      { query: trimmed, exclude_ids: excludeIds },
      RECALL_LIMIT,
    );
    if (state.openMemory !== null || state.query.trim() !== trimmed) return;
    state.suggestions = suggestions;
    renderRecall();
    if (state.graphOpen && state.graphLayout) {
      renderGraphSvg();
    }
    return;
  }

  state.suggestions = [];
  renderRecall();
  if (state.graphOpen && state.graphLayout) {
    renderGraphSvg();
  }
}

async function openMemoryById(id: number): Promise<void> {
  const seq = ++openSeq;
  cancelDwellTimer();
  closeDeleteConfirm();
  closeLinkPicker();
  clearUnsavedGuard();

  try {
    const mem = await api.getMemory(id);
    if (seq !== openSeq) return;
    if (!mem) {
      showToast("That memory could not be found.", "error");
      await refreshList(true);
      return;
    }

    state.graphOpen = false;
    state.openMemory = mem;
    state.isNewDraft = false;
    state.editorMode = "read";
    state.savedTitle = mem.title;
    state.savedBody = mem.body;
    state.neighbors = [];
    state.neighborsForId = null;
    dom.editorTitle.value = mem.title;
    dom.editorBody.value = mem.body;
    syncBodyGrow();
    renderEditorShell();
    renderList();

    scheduleDwellUse(mem.id);
    await Promise.all([refreshNeighbors(), refreshRecall()]);
  } catch (err) {
    showToast(`Failed to open memory: ${errorMessage(err)}`, "error");
  }
}

async function openOrCreateByTitle(title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) return;
  try {
    const match = await api.memoryByTitle(trimmed);
    if (match) {
      guardUnsaved(() => void openMemoryById(match.id));
    } else {
      guardUnsaved(() => startNewDraft(trimmed));
    }
  } catch (err) {
    showToast(`Could not resolve "${trimmed}": ${errorMessage(err)}`, "error");
  }
}

function startNewDraft(initialTitle = ""): void {
  cancelDwellTimer();
  closeDeleteConfirm();
  closeLinkPicker();
  clearUnsavedGuard();

  state.graphOpen = false;
  state.openMemory = null;
  state.isNewDraft = true;
  state.editorMode = "edit";
  state.markedUsedForOpen = false;
  state.savedTitle = "";
  state.savedBody = "";
  state.neighbors = [];
  state.neighborsForId = null;
  dom.editorTitle.value = initialTitle;
  dom.editorBody.value = "";
  syncBodyGrow();
  renderEditorShell();
  renderList();
  void refreshRecall();
  if (initialTitle.trim().length > 0) {
    dom.editorBody.focus();
  } else {
    dom.editorTitle.focus();
  }
}

function closeEditor(): void {
  cancelDwellTimer();
  closeDeleteConfirm();
  closeLinkPicker();
  clearUnsavedGuard();

  state.openMemory = null;
  state.isNewDraft = false;
  state.editorMode = "read";
  state.markedUsedForOpen = false;
  state.savedTitle = "";
  state.savedBody = "";
  state.neighbors = [];
  state.neighborsForId = null;
  renderEditorShell();
  renderList();
  void refreshRecall();
}

// One save at a time: a second Ctrl+S or click while the first is in flight would otherwise add a new draft twice.
let saveInFlight: Promise<boolean> | null = null;
function saveCurrentMemory(): Promise<boolean> {
  saveInFlight ??= saveCurrentMemoryNow().finally(() => {
    saveInFlight = null;
  });
  return saveInFlight;
}

async function saveCurrentMemoryNow(): Promise<boolean> {
  if (!isEditorOpen()) return false;
  const title = dom.editorTitle.value;
  const body = dom.editorBody.value;
  const wasNewDraft = state.isNewDraft;
  if (wasNewDraft && !title.trim() && !body.trim()) {
    return false;
  }

  try {
    let targetId: number;
    if (wasNewDraft) {
      targetId = await api.addMemory(title, body);
    } else if (state.openMemory) {
      targetId = state.openMemory.id;
      await api.updateMemory(targetId, title, body);
    } else {
      return false;
    }

    cancelDwellTimer();
    let learnedToast: string | null = null;
    let refreshedNeighbors: Edge[] | null = null;
    const didMarkUse = !state.markedUsedForOpen;

    if (didMarkUse) {
      const beforeNeighbors = wasNewDraft
        ? []
        : state.neighborsForId === targetId
          ? state.neighbors
          : await api.neighbors(targetId);
      state.markedUsedForOpen = true;
      await api.markUsed(targetId);
      refreshedNeighbors = await api.neighbors(targetId);
      const freshForDiff = await api.getMemory(targetId);
      const displayTitle = freshForDiff?.title ?? (title.trim() || "Untitled");
      recordSessionTrail(targetId, displayTitle);
      learnedToast = formatLearnedToast(beforeNeighbors, refreshedNeighbors, displayTitle);

      if (freshForDiff) {
        state.openMemory = freshForDiff;
        state.isNewDraft = false;
        state.editorMode = "read";
        state.savedTitle = freshForDiff.title;
        state.savedBody = freshForDiff.body;
        dom.editorTitle.value = freshForDiff.title;
        dom.editorBody.value = freshForDiff.body;
        syncBodyGrow();
      }
      state.neighbors = refreshedNeighbors;
      state.neighborsForId = targetId;
      renderConnections();
    } else {
      const fresh = await api.getMemory(targetId);
      if (fresh) {
        state.openMemory = fresh;
        state.isNewDraft = false;
        state.editorMode = "read";
        state.savedTitle = fresh.title;
        state.savedBody = fresh.body;
        dom.editorTitle.value = fresh.title;
        dom.editorBody.value = fresh.body;
        syncBodyGrow();
        updateSessionTrailTitle(fresh.id, fresh.title);
      }
    }

    renderEditorShell();
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(true),
      didMarkUse ? Promise.resolve() : refreshNeighbors(),
      refreshRecall(),
    ]);
    if (learnedToast) {
      showToast(learnedToast, "learned");
    } else {
      showToast("Saved");
    }
    return true;
  } catch (err) {
    showToast(`Save failed: ${errorMessage(err)}`, "error");
    return false;
  }
}

async function deleteCurrentMemory(): Promise<void> {
  const mem = state.openMemory;
  if (!mem) return;
  try {
    await api.deleteMemory(mem.id);
    removeFromSessionTrail(mem.id);
    if (state.graphFocusId === mem.id) {
      state.graphFocusId = null;
    }
    closeEditor();
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(false),
      refreshRecall(),
    ]);
    showToast(`Deleted "${mem.title}"`);
  } catch (err) {
    showToast(`Delete failed: ${errorMessage(err)}`, "error");
  }
}

async function handleAddLink(otherId: number, otherTitle: string): Promise<void> {
  const openId = state.openMemory?.id;
  if (!openId) return;
  try {
    await api.link(openId, otherId);
    closeLinkPicker();
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshNeighbors(),
      refreshRecall(),
      state.graphOpen ? refreshGraph(true) : Promise.resolve(),
    ]);
    showToast(`Linked to "${otherTitle}"`);
  } catch (err) {
    showToast(`Link failed: ${errorMessage(err)}`, "error");
  }
}

async function handleUnlink(otherId: number, otherTitle: string): Promise<void> {
  const openId = state.openMemory?.id;
  if (!openId) return;
  try {
    await api.unlink(openId, otherId);
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshNeighbors(),
      refreshRecall(),
      state.graphOpen ? refreshGraph(true) : Promise.resolve(),
    ]);
    showToast(`Marked "${otherTitle}" as not related`);
  } catch (err) {
    showToast(`Unlink failed: ${errorMessage(err)}`, "error");
  }
}

async function handleImportFolder(): Promise<void> {
  try {
    const dir = await pickDirectory();
    if (!dir) return;
    const report = await api.importDir(dir);
    state.lastImportDir = dir;
    renderResyncButton();
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(true),
      refreshNeighbors(),
      refreshRecall(),
      state.graphOpen ? refreshGraph(true) : Promise.resolve(),
    ]);
    showToast(formatImportSummary(report));
  } catch (err) {
    showToast(`Import failed: ${errorMessage(err)}`, "error");
  }
}

async function handleResync(): Promise<void> {
  try {
    const report = await api.resync();
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(true),
      refreshNeighbors(),
      refreshRecall(),
      state.graphOpen ? refreshGraph(true) : Promise.resolve(),
    ]);
    showToast(formatImportSummary(report));
  } catch (err) {
    showToast(`Re-sync failed: ${errorMessage(err)}`, "error");
  }
}

/* Graph view */

function getGraphStageSize(): { width: number; height: number } {
  const rect = dom.graphSvg.getBoundingClientRect();
  return {
    width: rect.width > 40 ? rect.width : 800,
    height: rect.height > 40 ? rect.height : 600,
  };
}

function updateGraphScaledPositions(scale: number): void {
  for (const edge of renderedGraphEdges) {
    let x1 = edge.p1.x * scale;
    let y1 = edge.p1.y * scale;
    let x2 = edge.p2.x * scale;
    let y2 = edge.p2.y * scale;

    if (edge.dualOffset !== 0) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        const nx = (-dy / len) * edge.dualOffset;
        const ny = (dx / len) * edge.dualOffset;
        x1 += nx;
        y1 += ny;
        x2 += nx;
        y2 += ny;
      }
    }

    edge.line.setAttribute("x1", x1.toFixed(2));
    edge.line.setAttribute("y1", y1.toFixed(2));
    edge.line.setAttribute("x2", x2.toFixed(2));
    edge.line.setAttribute("y2", y2.toFixed(2));
  }

  for (const node of renderedGraphNodes) {
    const transform = `translate(${(node.x * scale).toFixed(2)} ${(node.y * scale).toFixed(2)})`;
    node.g.setAttribute("transform", transform);
    node.label.setAttribute("transform", transform);
  }
}

function applyGraphTransform(forceScaleUpdate = false): void {
  const { tx, ty, scale } = state.graphTransform;
  // Keep #graph-viewport unscaled (translation only) so circles and 12 px labels stay crisp at any zoom.
  dom.graphViewport.setAttribute("transform", `translate(${tx.toFixed(2)} ${ty.toFixed(2)})`);
  if (forceScaleUpdate || scale !== lastRenderedGraphScale) {
    updateGraphScaledPositions(scale);
    lastRenderedGraphScale = scale;
  }
}

function fitGraphToView(): void {
  const layout = state.graphLayout;
  if (!layout || layout.nodes.length === 0) return;
  const { width, height } = getGraphStageSize();
  const focusId = activeGraphFocusId();
  const visibleLabels = selectVisibleLabelIds(
    layout.nodes,
    focusId ?? state.openMemory?.id ?? null,
    20,
  );
  const labelHalfWidths = new Map<number, number>();
  for (const entry of renderedGraphNodes) {
    if (!entry.isLabeled) continue;
    const measured = entry.label.getComputedTextLength();
    if (Number.isFinite(measured) && measured > 0) {
      labelHalfWidths.set(entry.id, measured / 2 + 4);
    }
  }
  state.graphTransform = computeFitTransform(layout.nodes, width, height, {
    visibleLabelIds: visibleLabels,
    labelHalfWidths,
    minScale: GRAPH_MIN_SCALE,
    maxScale: GRAPH_FIT_MAX_SCALE,
    fillRatio: 0.85,
  });
  applyGraphTransform();
}

function zoomGraphAt(factor: number, screenX: number, screenY: number): void {
  const prev = state.graphTransform;
  const nextScale = Math.min(GRAPH_MAX_SCALE, Math.max(GRAPH_MIN_SCALE, prev.scale * factor));
  if (nextScale === prev.scale) return;
  const ratio = nextScale / prev.scale;
  state.graphTransform = {
    tx: screenX - (screenX - prev.tx) * ratio,
    ty: screenY - (screenY - prev.ty) * ratio,
    scale: nextScale,
  };
  applyGraphTransform();
}

function zoomGraphCenter(factor: number): void {
  const { width, height } = getGraphStageSize();
  zoomGraphAt(factor, width / 2, height / 2);
}

function activeGraphFocusId(): number | null {
  if (state.graphScope !== "around") return null;
  return state.graphFocusId ?? state.openMemory?.id ?? null;
}

function updateGraphScopeButtons(): void {
  const hasFocusTarget = (state.graphFocusId ?? state.openMemory?.id ?? null) !== null;
  dom.btnGraphAround.disabled = !hasFocusTarget;
  dom.btnGraphAround.setAttribute("aria-pressed", String(state.graphScope === "around"));
  dom.btnGraphMostUsed.setAttribute("aria-pressed", String(state.graphScope === "most_used"));
}

function renderGraphSvg(): void {
  updateGraphScopeButtons();
  const data = state.graphData;
  const layout = state.graphLayout;

  if (!data || !layout || layout.nodes.length === 0) {
    renderedGraphEdges = [];
    renderedGraphNodes = [];
    dom.graphViewport.replaceChildren();
    dom.graphSvg.setAttribute("hidden", "");
    dom.graphHint.hidden = true;
    dom.graphEmpty.hidden = false;
    dom.graphMeta.textContent = "0 nodes";
    return;
  }

  dom.graphSvg.removeAttribute("hidden");
  dom.graphHint.hidden = false;
  dom.graphEmpty.hidden = true;

  const focusId = activeGraphFocusId();
  const focusNode = focusId !== null ? layout.nodes.find((n) => n.id === focusId) : null;
  const nodeWord = layout.nodes.length === 1 ? "node" : "nodes";
  const edgeWord = data.edges.length === 1 ? "edge" : "edges";
  dom.graphMeta.textContent = focusNode
    ? `Around "${truncateGraphLabel(focusNode.title, 24)}" \u00B7 ${layout.nodes.length} ${nodeWord} \u00B7 ${data.edges.length} ${edgeWord}`
    : `${layout.nodes.length} ${nodeWord} \u00B7 ${data.edges.length} ${edgeWord}`;

  const posById = layout.positions;
  const visibleLabels = selectVisibleLabelIds(layout.nodes, focusId ?? state.openMemory?.id ?? null, 20);
  const openId = state.openMemory?.id ?? null;
  const suggestionIds = new Set(state.suggestions.map((s) => s.id));

  // Count how many edge kinds share each unordered pair so dual edges stay visibly parallel at any zoom.
  const pairCounts = new Map<string, number>();
  for (const e of data.edges) {
    const key = e.a < e.b ? `${e.a}:${e.b}` : `${e.b}:${e.a}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }

  const edgesGroup = document.createElementNS(SVG_NS, "g");
  edgesGroup.setAttribute("class", "graph-edges");
  const nextEdges: RenderedGraphEdge[] = [];

  for (const edge of data.edges) {
    const p1 = posById.get(edge.a);
    const p2 = posById.get(edge.b);
    if (!p1 || !p2) continue;

    const pairKey = edge.a < edge.b ? `${edge.a}:${edge.b}` : `${edge.b}:${edge.a}`;
    const dualOffset =
      (pairCounts.get(pairKey) ?? 0) > 1 ? (edge.kind === "linked" ? -2 : 2) : 0;

    const line = document.createElementNS(SVG_NS, "line");
    if (edge.kind === "linked") {
      line.setAttribute("class", "graph-edge graph-edge-linked");
    } else {
      line.setAttribute("class", "graph-edge graph-edge-learned");
      const opacity = Math.min(0.95, Math.max(0.25, 0.25 + 0.7 * Math.min(1, edge.weight)));
      line.setAttribute("stroke-opacity", opacity.toFixed(2));
    }
    edgesGroup.appendChild(line);
    nextEdges.push({ line, p1, p2, dualOffset });
  }

  const nodesGroup = document.createElementNS(SVG_NS, "g");
  nodesGroup.setAttribute("class", "graph-nodes");
  const labelsGroup = document.createElementNS(SVG_NS, "g");
  labelsGroup.setAttribute("class", "graph-labels");
  labelsGroup.setAttribute("aria-hidden", "true");
  const nextNodes: RenderedGraphNode[] = [];

  // Draw focus and open nodes last so they sit above neighbouring nodes and labels.
  const orderedNodes = [...layout.nodes].sort((a, b) => {
    const rank = (id: number) => (id === openId ? 2 : id === focusId ? 1 : 0);
    return rank(a.id) - rank(b.id);
  });

  for (const node of orderedNodes) {
    const isOpen = openId === node.id;
    const isFocus = focusId === node.id;
    const isLabeled = visibleLabels.has(node.id);

    const g = document.createElementNS(SVG_NS, "g");
    const classes = ["graph-node"];
    if (isOpen) classes.push("is-open");
    if (isFocus) classes.push("is-focus");
    if (isLabeled) classes.push("is-labeled");
    g.setAttribute("class", classes.join(" "));
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    const usesLabel = node.uses === 1 ? "use" : "uses";
    const linksLabel = node.degree === 1 ? "link" : "links";
    g.setAttribute("aria-label", `${node.title}, ${node.uses} ${usesLabel}, ${node.degree} ${linksLabel}`);
    g.dataset.id = String(node.id);

    const titleEl = document.createElementNS(SVG_NS, "title");
    titleEl.textContent = node.title;
    g.appendChild(titleEl);

    if (suggestionIds.has(node.id) && !isOpen) {
      const ring = document.createElementNS(SVG_NS, "circle");
      ring.setAttribute("class", "graph-node-ring");
      ring.setAttribute("cx", "0");
      ring.setAttribute("cy", "0");
      ring.setAttribute("r", (node.radius + 4).toFixed(2));
      g.appendChild(ring);
    }

    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("class", "graph-node-dot");
    circle.setAttribute("cx", "0");
    circle.setAttribute("cy", "0");
    circle.setAttribute("r", node.radius.toFixed(2));
    g.appendChild(circle);

    const label = document.createElementNS(SVG_NS, "text");
    const labelClasses = ["graph-node-label"];
    if (isLabeled) labelClasses.push("is-labeled");
    if (isOpen) labelClasses.push("is-open");
    if (isFocus) labelClasses.push("is-focus");
    label.setAttribute("class", labelClasses.join(" "));
    label.setAttribute("x", "0");
    label.setAttribute("y", (node.radius + 14).toFixed(2));
    label.setAttribute("text-anchor", "middle");
    label.dataset.id = String(node.id);
    label.textContent = truncateGraphLabel(node.title);
    labelsGroup.appendChild(label);

    let hovered = false;
    let focused = false;
    const syncLabelActive = () => {
      const active = hovered || focused;
      label.classList.toggle("is-active", active);
      if (active) {
        labelsGroup.appendChild(label);
      }
    };
    g.addEventListener("pointerenter", () => {
      hovered = true;
      syncLabelActive();
    });
    g.addEventListener("pointerleave", () => {
      hovered = false;
      syncLabelActive();
    });
    g.addEventListener("focus", () => {
      focused = true;
      syncLabelActive();
    });
    g.addEventListener("blur", () => {
      focused = false;
      syncLabelActive();
    });

    g.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.shiftKey) {
        state.graphFocusId = node.id;
        state.graphScope = "around";
        void refreshGraph(false);
      } else {
        guardUnsaved(() => void openMemoryById(node.id));
      }
    });

    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) {
          state.graphFocusId = node.id;
          state.graphScope = "around";
          void refreshGraph(false);
        } else {
          guardUnsaved(() => void openMemoryById(node.id));
        }
      }
    });

    nodesGroup.appendChild(g);
    nextNodes.push({ id: node.id, x: node.x, y: node.y, g, label, isLabeled });
  }

  renderedGraphEdges = nextEdges;
  renderedGraphNodes = nextNodes;
  dom.graphViewport.replaceChildren(edgesGroup, nodesGroup, labelsGroup);
  applyGraphTransform(true);
}

async function refreshGraph(preservePositions: boolean): Promise<void> {
  const seq = ++graphSeq;
  let focus = activeGraphFocusId();
  if (state.graphScope === "around" && focus === null) {
    state.graphScope = "most_used";
    focus = null;
  }

  try {
    const hadNodes = (state.graphLayout?.nodes.length ?? 0) > 0;
    let data = await api.graph(focus, GRAPH_LIMIT);
    if (seq !== graphSeq || !state.graphOpen) return;

    if (focus !== null && data.nodes.length === 0) {
      state.graphFocusId = null;
      state.graphScope = "most_used";
      focus = null;
      data = await api.graph(null, GRAPH_LIMIT);
      if (seq !== graphSeq || !state.graphOpen) return;
    }

    const { width, height } = getGraphStageSize();
    const layout = layoutGraph(data.nodes, data.edges, {
      width,
      height,
      iterations: 300,
      focusId: focus,
      initialPositions: preservePositions ? state.graphPositions : undefined,
    });

    state.graphData = data;
    state.graphLayout = layout;
    state.graphPositions = layout.positions;
    renderGraphSvg();

    if (!preservePositions || !hadNodes) {
      fitGraphToView();
    }
  } catch (err) {
    showToast(`Failed to load graph: ${errorMessage(err)}`, "error");
  }
}

function enterGraphMode(): void {
  cancelDwellTimer();
  state.graphOpen = true;
  if (state.openMemory) {
    state.graphFocusId = state.openMemory.id;
    state.graphScope = "around";
  } else {
    state.graphFocusId = null;
    state.graphScope = "most_used";
  }
  renderEditorShell();
  void refreshGraph(false);
}

function exitGraphMode(): void {
  state.graphOpen = false;
  panState = null;
  dom.graphSvg.classList.remove("is-panning");
  renderEditorShell();
  if (state.openMemory && !state.markedUsedForOpen) {
    scheduleDwellUse(state.openMemory.id);
  }
}

function toggleGraphMode(): void {
  if (state.graphOpen) {
    exitGraphMode();
  } else {
    guardUnsaved(() => enterGraphMode());
  }
}

function renderConnectModal(config: McpConfig): void {
  dom.modalMissingExe.hidden = config.exe !== null;
  dom.modalDbPath.textContent = config.db;
  dom.snippetClaudeDesktop.textContent = config.claude_desktop;
  dom.snippetClaudeCode.textContent = config.claude_code;
  dom.snippetCursor.textContent = config.cursor;
}

async function openConnectModal(trigger: HTMLElement): Promise<void> {
  state.lastModalTrigger = trigger;
  try {
    const config = await api.mcpConfig();
    renderConnectModal(config);
    dom.connectModal.hidden = false;
    dom.btnCloseModal.focus();
  } catch (err) {
    showToast(`Could not load MCP config: ${errorMessage(err)}`, "error");
  }
}

function closeConnectModal(): void {
  dom.connectModal.hidden = true;
  state.lastModalTrigger?.focus();
  state.lastModalTrigger = null;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "true");
  ta.className = "sr-only";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

function wireCopyButtons(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".btn-copy"));
  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.copyTarget;
      if (!targetId) return;
      const text = document.getElementById(targetId)?.textContent ?? "";
      void copyText(text)
        .then(() => {
          const label = btn.querySelector("span:last-child");
          const iconHolder = btn.querySelector<HTMLElement>(".btn-icon");
          if (label) label.textContent = "Copied";
          if (iconHolder) {
            iconHolder.replaceChildren(createIcon("check", 15));
          }
          window.setTimeout(() => {
            if (label) label.textContent = "Copy";
            if (iconHolder) {
              iconHolder.replaceChildren(createIcon("copy", 15));
            }
          }, 1800);
        })
        .catch((err) => {
          showToast(`Copy failed: ${errorMessage(err)}`, "error");
        });
    });
  }
}

function handleModalTabTrap(e: KeyboardEvent): void {
  if (e.key !== "Tab" || dom.connectModal.hidden) return;
  const focusables = Array.from(
    dom.connectModal.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function scheduleSearch(): void {
  if (searchTimer !== null) {
    window.clearTimeout(searchTimer);
  }
  searchTimer = window.setTimeout(() => {
    searchTimer = null;
    void runSearchAndRecall();
  }, SEARCH_DEBOUNCE_MS);
}

async function runSearchAndRecall(): Promise<void> {
  try {
    await refreshList(false);
    if (!state.openMemory) {
      await refreshRecall();
    }
  } catch (err) {
    showToast(`Search failed: ${errorMessage(err)}`, "error");
  }
}

function handleListNavigation(e: KeyboardEvent): void {
  const items = currentListItems();
  if (items.length === 0) return;
  const focusInList = document.activeElement !== dom.searchInput;

  if (e.key === "ArrowDown") {
    e.preventDefault();
    state.activeListIndex = Math.min(items.length - 1, state.activeListIndex + 1);
    syncActiveListDescendant(focusInList);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    state.activeListIndex = Math.max(0, state.activeListIndex - 1);
    syncActiveListDescendant(focusInList);
  } else if (e.key === "Enter" && state.activeListIndex >= 0) {
    const item = items[state.activeListIndex];
    if (!item) return;
    e.preventDefault();
    guardUnsaved(() => void openMemoryById(item.id));
  }
}

function handleGlobalKeydown(e: KeyboardEvent): void {
  if (!dom.connectModal.hidden) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeConnectModal();
    } else {
      handleModalTabTrap(e);
    }
    return;
  }

  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") {
    e.preventDefault();
    dom.searchInput.focus();
    dom.searchInput.select();
    return;
  }
  if (mod && e.key.toLowerCase() === "n") {
    e.preventDefault();
    guardUnsaved(() => startNewDraft());
    return;
  }
  if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (isEditing() && !dom.btnSave.disabled) {
      void saveCurrentMemory();
    }
    return;
  }

  if (
    !mod &&
    !e.altKey &&
    e.key.toLowerCase() === "e" &&
    !isTextInputElement(document.activeElement)
  ) {
    if (!state.graphOpen && state.openMemory && !state.isNewDraft && state.editorMode === "read") {
      e.preventDefault();
      enterEditMode();
      return;
    }
  }

  if (e.key === "Escape") {
    if (state.recallDrawerOpen) {
      e.preventDefault();
      setRecallDrawer(false);
      dom.btnToggleRecall.focus();
      return;
    }
    if (state.linkPickerOpen) {
      e.preventDefault();
      closeLinkPicker();
      dom.btnAddLink.focus();
      return;
    }
    if (!dom.deleteConfirm.hidden) {
      e.preventDefault();
      closeDeleteConfirm();
      dom.btnDelete.focus();
      return;
    }
    if (!dom.unsavedBanner.hidden) {
      e.preventDefault();
      clearUnsavedGuard();
      return;
    }
    if (document.activeElement === dom.searchInput && state.query.length > 0) {
      e.preventDefault();
      state.query = "";
      dom.searchInput.value = "";
      void runSearchAndRecall();
      return;
    }
    if (!state.graphOpen && isEditing()) {
      e.preventDefault();
      if (state.isNewDraft) {
        guardUnsaved(() => closeEditor());
      } else {
        guardUnsaved(() => exitEditMode());
      }
      return;
    }
    e.preventDefault();
    dom.searchInput.focus();
    dom.searchInput.select();
  }
}

async function pollDataVersion(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const version = await api.dataVersion();
    if (state.lastDataVersion === null) {
      state.lastDataVersion = version;
      return;
    }
    if (version === state.lastDataVersion) {
      return;
    }
    state.lastDataVersion = version;

    // External commit detected (e.g. an AI client wrote over MCP): refresh without clobbering edits.
    await Promise.all([refreshStats(), refreshList(true)]);

    if (state.openMemory) {
      const openId = state.openMemory.id;
      const latest = await api.getMemory(openId);
      if (!latest) {
        removeFromSessionTrail(openId);
        if (state.graphFocusId === openId) {
          state.graphFocusId = null;
        }
        if (!isDirty()) {
          closeEditor();
          showToast("The open memory was removed externally.");
        } else {
          showToast("The open memory was deleted externally; your unsaved edits remain.");
        }
      } else if (state.openMemory?.id === openId) {
        state.openMemory = latest;
        updateSessionTrailTitle(latest.id, latest.title);
        if (!isDirty()) {
          state.savedTitle = latest.title;
          state.savedBody = latest.body;
          dom.editorTitle.value = latest.title;
          dom.editorBody.value = latest.body;
          syncBodyGrow();
          if (state.editorMode === "read") {
            renderReadView();
          }
        }
        renderEditorMeta();
      }
      await Promise.all([refreshNeighbors(), refreshRecall()]);
    } else if (state.query.trim()) {
      await refreshRecall();
    }

    if (state.graphOpen) {
      await refreshGraph(true);
    }
  } catch {
    // Polling failures are non-fatal; the next tick will retry.
  } finally {
    polling = false;
  }
}

function wireGraphEvents(): void {
  dom.btnGraph.addEventListener("click", toggleGraphMode);

  dom.btnGraphAround.addEventListener("click", () => {
    const target = state.graphFocusId ?? state.openMemory?.id ?? null;
    if (target === null) return;
    state.graphFocusId = target;
    state.graphScope = "around";
    void refreshGraph(false);
  });

  dom.btnGraphMostUsed.addEventListener("click", () => {
    state.graphScope = "most_used";
    void refreshGraph(false);
  });

  dom.btnGraphZoomIn.addEventListener("click", () => zoomGraphCenter(1.25));
  dom.btnGraphZoomOut.addEventListener("click", () => zoomGraphCenter(1 / 1.25));
  dom.btnGraphFit.addEventListener("click", fitGraphToView);

  dom.graphSvg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if ((e.target as Element | null)?.closest(".graph-node")) return;
    panState = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
    dom.graphSvg.setPointerCapture(e.pointerId);
    dom.graphSvg.classList.add("is-panning");
  });

  dom.graphSvg.addEventListener("pointermove", (e) => {
    if (!panState || panState.pointerId !== e.pointerId) return;
    const dx = e.clientX - panState.lastX;
    const dy = e.clientY - panState.lastY;
    panState.lastX = e.clientX;
    panState.lastY = e.clientY;
    state.graphTransform.tx += dx;
    state.graphTransform.ty += dy;
    applyGraphTransform();
  });

  const endPan = (e: PointerEvent) => {
    if (!panState || panState.pointerId !== e.pointerId) return;
    panState = null;
    dom.graphSvg.classList.remove("is-panning");
    if (dom.graphSvg.hasPointerCapture(e.pointerId)) {
      dom.graphSvg.releasePointerCapture(e.pointerId);
    }
  };
  dom.graphSvg.addEventListener("pointerup", endPan);
  dom.graphSvg.addEventListener("pointercancel", endPan);

  dom.graphSvg.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = dom.graphSvg.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomGraphAt(factor, sx, sy);
    },
    { passive: false },
  );
}

function wireEvents(): void {
  dom.btnNew.addEventListener("click", () => guardUnsaved(() => startNewDraft()));
  dom.emptyNew.addEventListener("click", () => startNewDraft());

  dom.btnImport.addEventListener("click", () => void handleImportFolder());
  dom.emptyImport.addEventListener("click", () => void handleImportFolder());
  dom.btnResync.addEventListener("click", () => void handleResync());

  dom.btnConnect.addEventListener("click", () => void openConnectModal(dom.btnConnect));
  dom.emptyConnect.addEventListener("click", () => void openConnectModal(dom.emptyConnect));
  dom.btnCloseModal.addEventListener("click", closeConnectModal);
  dom.connectModal.addEventListener("click", (e) => {
    if (e.target === dom.connectModal) {
      closeConnectModal();
    }
  });

  dom.btnToggleRecall.addEventListener("click", () => {
    setRecallDrawer(!state.recallDrawerOpen);
  });
  dom.btnCloseRecall.addEventListener("click", () => {
    setRecallDrawer(false);
    dom.btnToggleRecall.focus();
  });
  dom.recallBackdrop.addEventListener("click", () => setRecallDrawer(false));

  dom.searchInput.addEventListener("input", () => {
    state.query = dom.searchInput.value;
    dom.btnClearSearch.hidden = state.query.length === 0;
    dom.searchKbd.hidden = state.query.length > 0;
    scheduleSearch();
  });
  dom.searchInput.addEventListener("keydown", handleListNavigation);
  dom.memoryList.addEventListener("keydown", handleListNavigation);

  dom.btnClearSearch.addEventListener("click", () => {
    state.query = "";
    dom.searchInput.value = "";
    dom.searchInput.focus();
    void runSearchAndRecall();
  });

  dom.editorTitle.addEventListener("input", updateDirtyUi);
  dom.editorBody.addEventListener("input", () => {
    syncBodyGrow();
    updateDirtyUi();
  });

  dom.btnEdit.addEventListener("click", enterEditMode);
  dom.btnCancelEdit.addEventListener("click", () => guardUnsaved(() => exitEditMode()));
  dom.readContent.addEventListener("dblclick", (e) => {
    if ((e.target as HTMLElement | null)?.closest("button.wikilink")) return;
    enterEditMode();
  });
  dom.readBody.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("button.wikilink");
    if (!btn) return;
    const title = btn.dataset.title?.trim();
    if (!title) return;
    void openOrCreateByTitle(title);
  });

  dom.btnSave.addEventListener("click", () => void saveCurrentMemory());
  dom.btnDiscardDraft.addEventListener("click", closeEditor);
  dom.btnDelete.addEventListener("click", openDeleteConfirm);
  dom.btnDeleteCancel.addEventListener("click", () => {
    closeDeleteConfirm();
    dom.btnDelete.focus();
  });
  dom.btnDeleteConfirm.addEventListener("click", () => void deleteCurrentMemory());

  dom.btnGuardSave.addEventListener("click", async () => {
    const next = state.pendingNavigation;
    const saved = await saveCurrentMemory();
    if (saved) {
      clearUnsavedGuard();
      next?.();
    }
  });
  dom.btnGuardDiscard.addEventListener("click", () => {
    const next = state.pendingNavigation;
    clearUnsavedGuard();
    next?.();
  });
  dom.btnGuardCancel.addEventListener("click", clearUnsavedGuard);

  dom.btnAddLink.addEventListener("click", () => {
    if (state.linkPickerOpen) {
      closeLinkPicker();
    } else {
      void openLinkPicker();
    }
  });
  dom.btnCloseLinkPicker.addEventListener("click", () => {
    closeLinkPicker();
    dom.btnAddLink.focus();
  });
  dom.linkSearch.addEventListener("input", renderLinkCandidates);

  wireGraphEvents();
  wireCopyButtons();
  window.addEventListener("keydown", handleGlobalKeydown);
}

async function init(): Promise<void> {
  mountStaticIcons();
  wireEvents();

  try {
    const [version, lastDir] = await Promise.all([
      api.dataVersion(),
      api.lastImportDir(),
    ]);
    state.lastDataVersion = version;
    state.lastImportDir = lastDir;
    renderResyncButton();
    await Promise.all([refreshStats(), refreshList(false), refreshRecall()]);
  } catch (err) {
    showToast(`Failed to load memories: ${errorMessage(err)}`, "error");
  }

  window.setInterval(() => {
    void pollDataVersion();
  }, POLL_INTERVAL_MS);

  window.setInterval(() => {
    if (state.sessionTrail.length > 0) {
      renderSessionTrail();
    }
  }, TRAIL_STALE_CHECK_MS);
}

void init();
