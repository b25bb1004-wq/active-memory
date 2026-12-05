import { api, pickDirectory } from "./api";
import {
  basename,
  formatImportSummary,
  formatReason,
  formatRelativeTime,
  formatStats,
  formatWeight,
} from "./format";
import { createIcon, type IconName } from "./icons";
import type {
  Edge,
  Hit,
  McpConfig,
  Memory,
  MemorySummary,
  Stats,
  Suggestion,
} from "./types";

const SEARCH_DEBOUNCE_MS = 150;
const DWELL_USE_MS = 5000;
const POLL_INTERVAL_MS = 1500;
const RECENT_LIMIT = 60;
const SEARCH_LIMIT = 30;
const RECALL_LIMIT = 8;

type ListMode = "recent" | "search";

interface AppModel {
  mode: ListMode;
  query: string;
  recent: MemorySummary[];
  hits: Hit[];
  activeListIndex: number;
  openMemory: Memory | null;
  isNewDraft: boolean;
  savedTitle: string;
  savedBody: string;
  markedUsedForOpen: boolean;
  neighbors: Edge[];
  suggestions: Suggestion[];
  stats: Stats | null;
  lastImportDir: string | null;
  lastDataVersion: number | null;
  recallDrawerOpen: boolean;
  linkPickerOpen: boolean;
  pendingNavigation: (() => void) | null;
  lastModalTrigger: HTMLElement | null;
}

const state: AppModel = {
  mode: "recent",
  query: "",
  recent: [],
  hits: [],
  activeListIndex: -1,
  openMemory: null,
  isNewDraft: false,
  savedTitle: "",
  savedBody: "",
  markedUsedForOpen: false,
  neighbors: [],
  suggestions: [],
  stats: null,
  lastImportDir: null,
  lastDataVersion: null,
  recallDrawerOpen: false,
  linkPickerOpen: false,
  pendingNavigation: null,
  lastModalTrigger: null,
};

let searchTimer: number | null = null;
let dwellTimer: number | null = null;
let toastTimer: number | null = null;
let polling = false;
let searchSeq = 0;
let openSeq = 0;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

const dom = {
  brandIcon: byId<HTMLElement>("brand-icon"),
  btnNew: byId<HTMLButtonElement>("btn-new"),
  btnImport: byId<HTMLButtonElement>("btn-import"),
  btnResync: byId<HTMLButtonElement>("btn-resync"),
  btnConnect: byId<HTMLButtonElement>("btn-connect"),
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
  btnSave: byId<HTMLButtonElement>("btn-save"),
  btnDiscardDraft: byId<HTMLButtonElement>("btn-discard-draft"),
  btnDelete: byId<HTMLButtonElement>("btn-delete"),
  deleteConfirm: byId<HTMLElement>("delete-confirm"),
  btnDeleteConfirm: byId<HTMLButtonElement>("btn-delete-confirm"),
  btnDeleteCancel: byId<HTMLButtonElement>("btn-delete-cancel"),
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

  const holders = Array.from(document.querySelectorAll<HTMLElement>("[data-icon]"));
  for (const holder of holders) {
    const name = holder.dataset.icon as IconName | undefined;
    if (!name) continue;
    const size = holder.classList.contains("action-card-icon") ? 20 : 15;
    holder.appendChild(createIcon(name, size));
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function showToast(message: string, tone: "info" | "error" = "info"): void {
  dom.statusToast.textContent = message;
  dom.statusToast.dataset.tone = tone;
  dom.statusToast.hidden = false;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    dom.statusToast.hidden = true;
    toastTimer = null;
  }, tone === "error" ? 5000 : 3200);
}

function isEditorOpen(): boolean {
  return state.openMemory !== null || state.isNewDraft;
}

function isDirty(): boolean {
  if (!isEditorOpen()) return false;
  return dom.editorTitle.value !== state.savedTitle || dom.editorBody.value !== state.savedBody;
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

async function recordUseIfCurrent(memoryId: number): Promise<void> {
  if (state.openMemory?.id !== memoryId || state.markedUsedForOpen) {
    return;
  }
  state.markedUsedForOpen = true;
  try {
    await api.markUsed(memoryId);
    const updated = await api.getMemory(memoryId);
    if (updated && state.openMemory?.id === memoryId) {
      state.openMemory = updated;
      renderEditorMeta();
    }
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(true),
      refreshNeighbors(),
      refreshRecall(),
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
      snippet: h.snippet,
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

function renderEditorShell(): void {
  const open = isEditorOpen();
  dom.emptyState.hidden = open;
  dom.editorView.hidden = !open;
  if (!open) {
    clearUnsavedGuard();
    closeDeleteConfirm();
    closeLinkPicker();
    return;
  }

  dom.btnDelete.hidden = state.isNewDraft;
  dom.btnDiscardDraft.hidden = !state.isNewDraft;
  dom.connectionsSection.hidden = state.isNewDraft;
  if (state.isNewDraft) {
    closeDeleteConfirm();
    closeLinkPicker();
  }
  renderEditorMeta();
  updateDirtyUi();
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
  const edges = state.neighbors;
  dom.connectionsCount.textContent = String(edges.length);
  dom.connectionsList.replaceChildren();
  dom.connectionsEmpty.hidden = edges.length > 0;

  for (const edge of edges) {
    const li = document.createElement("li");
    li.className = "conn-row";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "conn-open";
    openBtn.textContent = edge.other_title;
    openBtn.title = edge.other_title;
    openBtn.addEventListener("click", () => {
      guardUnsaved(() => void openMemoryById(edge.other));
    });

    const meta = document.createElement("div");
    meta.className = "conn-meta";

    const kindChip = document.createElement("span");
    const isLinked = edge.kind === "link";
    kindChip.className = isLinked ? "chip" : "chip chip-accent";
    kindChip.textContent = isLinked ? "Linked" : "Learned";
    meta.appendChild(kindChip);

    const weightEl = document.createElement("span");
    weightEl.className = "conn-num";
    weightEl.title = "Effective weight";
    weightEl.textContent = `w ${formatWeight(edge.weight)}`;
    meta.appendChild(weightEl);

    const countEl = document.createElement("span");
    countEl.className = "conn-num";
    countEl.title = "Co-use count";
    countEl.textContent = `${edge.count}x`;
    meta.appendChild(countEl);

    const unlinkBtn = document.createElement("button");
    unlinkBtn.type = "button";
    unlinkBtn.className = "icon-btn icon-btn-danger";
    unlinkBtn.setAttribute("aria-label", `Unlink ${edge.other_title}`);
    unlinkBtn.title = "Not related (unlink)";
    unlinkBtn.appendChild(createIcon("x", 14));
    unlinkBtn.addEventListener("click", () => {
      void handleUnlink(edge.other, edge.other_title);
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
    dom.recallContext.textContent = `Spreading from search "${state.query.trim()}"`;
  } else {
    dom.recallContext.textContent = "Spreading activation";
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

    if (s.snippet) {
      const snip = document.createElement("p");
      snip.className = "suggestion-snippet";
      snip.textContent = s.snippet;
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

    const pctLabel = document.createElement("span");
    pctLabel.className = "act-pct";
    pctLabel.textContent = `${pct}%`;
    barRow.appendChild(pctLabel);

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
    renderConnections();
    return;
  }
  const id = state.openMemory.id;
  const edges = await api.neighbors(id);
  if (state.openMemory?.id !== id) return;
  state.neighbors = edges;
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
    return;
  }

  state.suggestions = [];
  renderRecall();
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

    state.openMemory = mem;
    state.isNewDraft = false;
    state.savedTitle = mem.title;
    state.savedBody = mem.body;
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

function startNewDraft(initialTitle = ""): void {
  cancelDwellTimer();
  closeDeleteConfirm();
  closeLinkPicker();
  clearUnsavedGuard();

  state.openMemory = null;
  state.isNewDraft = true;
  state.markedUsedForOpen = false;
  state.savedTitle = "";
  state.savedBody = "";
  state.neighbors = [];
  dom.editorTitle.value = initialTitle;
  dom.editorBody.value = "";
  syncBodyGrow();
  renderEditorShell();
  renderList();
  void refreshRecall();
  dom.editorTitle.focus();
}

function closeEditor(): void {
  cancelDwellTimer();
  closeDeleteConfirm();
  closeLinkPicker();
  clearUnsavedGuard();

  state.openMemory = null;
  state.isNewDraft = false;
  state.markedUsedForOpen = false;
  state.savedTitle = "";
  state.savedBody = "";
  state.neighbors = [];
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
  if (state.isNewDraft && !title.trim() && !body.trim()) {
    return false;
  }

  try {
    let targetId: number;
    if (state.isNewDraft) {
      targetId = await api.addMemory(title, body);
    } else if (state.openMemory) {
      targetId = state.openMemory.id;
      await api.updateMemory(targetId, title, body);
    } else {
      return false;
    }

    cancelDwellTimer();
    if (!state.markedUsedForOpen) {
      state.markedUsedForOpen = true;
      await api.markUsed(targetId);
    }

    const fresh = await api.getMemory(targetId);
    if (fresh) {
      state.openMemory = fresh;
      state.isNewDraft = false;
      state.savedTitle = fresh.title;
      state.savedBody = fresh.body;
      dom.editorTitle.value = fresh.title;
      dom.editorBody.value = fresh.body;
      syncBodyGrow();
    }

    renderEditorShell();
    await Promise.all([
      syncDataVersion(),
      refreshStats(),
      refreshList(true),
      refreshNeighbors(),
      refreshRecall(),
    ]);
    showToast("Saved");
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
    closeEditor();
    await Promise.all([syncDataVersion(), refreshStats(), refreshList(false), refreshRecall()]);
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
    await Promise.all([syncDataVersion(), refreshStats(), refreshNeighbors(), refreshRecall()]);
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
    await Promise.all([syncDataVersion(), refreshStats(), refreshNeighbors(), refreshRecall()]);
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
    ]);
    showToast(formatImportSummary(report));
  } catch (err) {
    showToast(`Re-sync failed: ${errorMessage(err)}`, "error");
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
    if (isEditorOpen() && !dom.btnSave.disabled) {
      void saveCurrentMemory();
    }
    return;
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
        if (!isDirty()) {
          closeEditor();
          showToast("The open memory was removed externally.");
        } else {
          showToast("The open memory was deleted externally; your unsaved edits remain.");
        }
      } else if (state.openMemory?.id === openId) {
        state.openMemory = latest;
        if (!isDirty()) {
          state.savedTitle = latest.title;
          state.savedBody = latest.body;
          dom.editorTitle.value = latest.title;
          dom.editorBody.value = latest.body;
          syncBodyGrow();
        }
        renderEditorMeta();
      }
      await Promise.all([refreshNeighbors(), refreshRecall()]);
    } else if (state.query.trim()) {
      await refreshRecall();
    }
  } catch {
    // Polling failures are non-fatal; the next tick will retry.
  } finally {
    polling = false;
  }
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
}

void init();
